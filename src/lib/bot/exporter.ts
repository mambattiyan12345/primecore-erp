import JSZip from "jszip";
import Papa from "papaparse";
import type { ExportDataset, ExportSheet } from "@/lib/bot/types";

// Strip XML 1.0 illegal control characters (Excel refuses workbooks containing them)
function stripInvalidXmlChars(value: string): string {
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

function escapeXml(value: string): string {
  return stripInvalidXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeSpreadsheetCell(value: string): string {
  // Neutralize spreadsheet formula injection (=, +, @, leading tab/CR) while preserving normal negative numbers (-123.45 / -12.5%)
  if (/^[=+@\t\r]/.test(value)) {
    return `'${value}`;
  }
  if (value.startsWith("-") && !/^-\d+(?:[.,]\d+)?%?$/.test(value.trim())) {
    return `'${value}`;
  }
  return value;
}

function sanitizeCsvCell(value: string): string {
  return sanitizeSpreadsheetCell(value);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeSheetName(name: string, index: number): string {
  const cleaned = name
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || `Sheet${index + 1}`;
}

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function isNumericCell(val: unknown, format?: string): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && (format === "currency" || format === "number")) {
    const cleaned = val.replace(/[₹$£€,\s]/g, "");
    if (cleaned !== "" && /^-?\d+(?:\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

/**
 * Generates RFC-4180 CSV in memory from the first (or requested) sheet of an ExportDataset.
 */
export function exportToCsv(dataset: ExportDataset, sheetIndex = 0): string {
  const sheet: ExportSheet = dataset.sheets[sheetIndex] ?? {
    name: "Report",
    columns: [],
    rows: [],
  };
  const fields = sheet.columns.map((c) => sanitizeCsvCell(c.label));
  const data = sheet.rows.map((row) =>
    sheet.columns.map((col) => {
      const raw = row[col.key];
      if (raw === null || raw === undefined) return "";
      return sanitizeCsvCell(String(raw));
    })
  );
  return Papa.unparse({ fields, data }, { quotes: false, newline: "\r\n" });
}

/**
 * Generates a real, Excel/LibreOffice/Google-Sheets-compatible multi-sheet OOXML `.xlsx`
 * workbook strictly in memory using `jszip` (zero filesystem writes).
 */
export async function exportToXlsx(dataset: ExportDataset): Promise<Uint8Array> {
  const zip = new JSZip();
  const sheets: ExportSheet[] =
    dataset.sheets.length > 0
      ? dataset.sheets
      : [{ name: "Summary", columns: [{ key: "note", label: "Note" }], rows: [] }];

  // Ensure unique Excel sheet names (<=31 chars)
  const usedNames = new Set<string>();
  const resolvedSheets = sheets.map((s, idx) => {
    let base = sanitizeSheetName(s.name, idx);
    let candidate = base;
    let suffix = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      const tag = `_${suffix++}`;
      candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
    }
    usedNames.add(candidate.toLowerCase());
    return { ...s, safeName: candidate };
  });

  // [Content_Types].xml
  const sheetOverrides = resolvedSheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join("");

  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      sheetOverrides +
      `</Types>`
  );

  // _rels/.rels
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`
  );

  // xl/workbook.xml
  const workbookSheetsXml = resolvedSheets
    .map(
      (s, i) =>
        `<sheet name="${escapeXml(s.safeName)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
    )
    .join("");

  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
      `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${workbookSheetsXml}</sheets>` +
      `</workbook>`
  );

  // xl/_rels/workbook.xml.rels
  const sheetRelsXml = resolvedSheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join("");
  const styleRelId = resolvedSheets.length + 1;

  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheetRelsXml +
      `<Relationship Id="rId${styleRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`
  );

  // xl/styles.xml
  // Style 0: default, Style 1: bold title, Style 2: styled table header (indigo fill + white bold), Style 3: currency/numeric right-aligned (#,##0.00)
  zip.file(
    "xl/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="3">` +
      `<font><sz val="10"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="13"/><color rgb="FF111827"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
      `</fonts>` +
      `<fills count="3">` +
      `<fill><patternFill patternType="none"/></fill>` +
      `<fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FF4F46E5"/><bgColor indexed="64"/></patternFill></fill>` +
      `</fills>` +
      `<borders count="2">` +
      `<border><left/><right/><top/><bottom/><diagonal/></border>` +
      `<border><left style="thin"><color rgb="FFE4E4E7"/></left><right style="thin"><color rgb="FFE4E4E7"/></right><top style="thin"><color rgb="FFE4E4E7"/></top><bottom style="thin"><color rgb="FFE4E4E7"/></bottom><diagonal/></border>` +
      `</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="4">` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` +
      `<xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>` +
      `</cellXfs>` +
      `</styleSheet>`
  );

  // Worksheets
  resolvedSheets.forEach((sheet, idx) => {
    const colWidths = sheet.columns.map((c) => Math.max(c.label.length + 4, 14));
    const rowsXml: string[] = [];
    let rowNum = 1;

    // Metadata banner on sheet 1
    if (idx === 0) {
      const metaTitle = sanitizeSpreadsheetCell(
        `${dataset.companyName ? `${dataset.companyName} — ` : ""}${dataset.title}`
      );
      rowsXml.push(
        `<row r="${rowNum}"><c r="A${rowNum}" t="inlineStr" s="1"><is><t>${escapeXml(metaTitle)}</t></is></c></row>`
      );
      rowNum++;
      const subParts = [
        dataset.subtitle,
        dataset.fiscalYear ? `FY: ${dataset.fiscalYear}` : null,
        dataset.companyTaxId ? `Tax ID: ${dataset.companyTaxId}` : null,
        dataset.currencyCode ? `Currency: ${dataset.currencyCode}` : null,
        `Generated: ${(dataset.generatedAt ?? new Date().toISOString()).slice(0, 19).replace("T", " ")} UTC`,
      ].filter(Boolean);
      if (subParts.length > 0) {
        rowsXml.push(
          `<row r="${rowNum}"><c r="A${rowNum}" t="inlineStr"><is><t>${escapeXml(sanitizeSpreadsheetCell(subParts.join(" | ")))}</t></is></c></row>`
        );
        rowNum++;
      }
      rowNum++; // blank spacer row
    }

    // Header row
    const headerCells = sheet.columns
      .map((col, cIdx) => {
        const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
        return `<c r="${ref}" t="inlineStr" s="2"><is><t>${escapeXml(sanitizeSpreadsheetCell(col.label))}</t></is></c>`;
      })
      .join("");
    rowsXml.push(`<row r="${rowNum}">${headerCells}</row>`);
    rowNum++;

    // Data rows
    for (const row of sheet.rows) {
      const cells = sheet.columns
        .map((col, cIdx) => {
          const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
          const val = row[col.key];
          const strVal = val === null || val === undefined ? "" : String(val);
          colWidths[cIdx] = Math.min(48, Math.max(colWidths[cIdx], strVal.length + 3));

          const numVal = isNumericCell(val, col.format);
          if (numVal !== null) {
            return `<c r="${ref}" s="3"><v>${numVal}</v></c>`;
          }
          const safeStrVal = sanitizeSpreadsheetCell(strVal);
          const needsSpacePreserve = /^\s|\s$/.test(safeStrVal);
          return `<c r="${ref}" t="inlineStr" s="0"><is><t${needsSpacePreserve ? ' xml:space="preserve"' : ""}>${escapeXml(safeStrVal)}</t></is></c>`;
        })
        .join("");
      rowsXml.push(`<row r="${rowNum}">${cells}</row>`);
      rowNum++;
    }

    const colsXml =
      sheet.columns.length > 0
        ? `<cols>${colWidths
            .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
            .join("")}</cols>`
        : "";

    zip.file(
      `xl/worksheets/sheet${idx + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        colsXml +
        `<sheetData>${rowsXml.join("")}</sheetData>` +
        `</worksheet>`
    );
  });

  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

export function exportToJson(dataset: ExportDataset): string {
  return JSON.stringify(
    {
      meta: {
        title: dataset.title,
        subtitle: dataset.subtitle ?? null,
        companyName: dataset.companyName ?? null,
        companyTaxId: dataset.companyTaxId ?? null,
        fiscalYear: dataset.fiscalYear ?? null,
        currencyCode: dataset.currencyCode ?? null,
        generatedAt: dataset.generatedAt ?? new Date().toISOString(),
      },
      kpis: dataset.kpis ?? [],
      sheets: dataset.sheets,
      advisoryNotes: dataset.advisoryNotes ?? [],
    },
    null,
    2
  );
}

export function exportToMarkdown(dataset: ExportDataset): string {
  const lines: string[] = [];
  lines.push(`# ${dataset.title}`);
  if (dataset.companyName || dataset.fiscalYear || dataset.companyTaxId) {
    lines.push(
      `> **${dataset.companyName ?? "Company"}**${dataset.companyTaxId ? ` • Tax ID: \`${dataset.companyTaxId}\`` : ""}${dataset.fiscalYear ? ` • ${dataset.fiscalYear}` : ""}${dataset.currencyCode ? ` • ${dataset.currencyCode}` : ""}`
    );
  }
  if (dataset.subtitle) lines.push(`\n${dataset.subtitle}`);
  if (dataset.kpis && dataset.kpis.length > 0) {
    lines.push("\n## Key Metrics\n");
    for (const k of dataset.kpis) {
      lines.push(`- **${k.label}**: ${k.value}`);
    }
  }
  for (const sheet of dataset.sheets) {
    lines.push(`\n## ${sheet.name}\n`);
    if (sheet.columns.length === 0) continue;
    lines.push(`| ${sheet.columns.map((c) => c.label.replace(/\|/g, "\\|")).join(" | ")} |`);
    lines.push(
      `| ${sheet.columns.map((c) => (c.align === "right" ? "---:" : "---")).join(" | ")} |`
    );
    for (const row of sheet.rows) {
      lines.push(
        `| ${sheet.columns
          .map((c) => String(row[c.key] ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " "))
          .join(" | ")} |`
      );
    }
  }
  if (dataset.advisoryNotes && dataset.advisoryNotes.length > 0) {
    lines.push("\n## Executive Recommendations\n");
    for (const note of dataset.advisoryNotes) {
      lines.push(`- **[${note.priority}] ${note.title}**: ${note.detail}`);
    }
  }
  return lines.join("\n");
}

/**
 * Branded print-ready Executive HTML/PDF document with company identity, KPIs,
 * tabular-nums tables, and CFO advisory guidance.
 */
export function exportToExecutiveHtml(dataset: ExportDataset): string {
  const kpiHtml =
    dataset.kpis && dataset.kpis.length > 0
      ? `<div class="kpis">${dataset.kpis
          .map(
            (k) =>
              `<div class="kpi"><div class="kpi-label">${escapeHtml(k.label)}</div><div class="kpi-val">${escapeHtml(k.value)}</div></div>`
          )
          .join("")}</div>`
      : "";

  const sheetsHtml = dataset.sheets
    .map((sheet) => {
      const thead = `<tr>${sheet.columns
        .map(
          (c) =>
            `<th class="${c.align === "right" ? "num" : ""}">${escapeHtml(c.label)}</th>`
        )
        .join("")}</tr>`;
      const tbody = sheet.rows
        .map(
          (row) =>
            `<tr>${sheet.columns
              .map(
                (c) =>
                  `<td class="${c.align === "right" || c.format === "currency" || c.format === "number" ? "num" : ""}">${escapeHtml(String(row[c.key] ?? ""))}</td>`
              )
              .join("")}</tr>`
        )
        .join("");
      return `<section class="sheet"><h2>${escapeHtml(sheet.name)}</h2><table><thead>${thead}</thead><tbody>${tbody}</tbody></table></section>`;
    })
    .join("");

  const advisoryHtml =
    dataset.advisoryNotes && dataset.advisoryNotes.length > 0
      ? `<section class="sheet"><h2>Executive CFO Guidance</h2><ul>${dataset.advisoryNotes
          .map(
            (n) =>
              `<li><span class="badge">${escapeHtml(n.priority)}</span> <strong>${escapeHtml(n.title)}</strong>: ${escapeHtml(n.detail)}</li>`
          )
          .join("")}</ul></section>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(dataset.title)} — ${escapeHtml(dataset.companyName ?? "PrimeCore ERP")}</title>
<style>
  body { font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111827; background: #fff; margin: 0; padding: 28px 36px; line-height: 1.45; }
  header { border-bottom: 2px solid #4F46E5; padding-bottom: 14px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; }
  .brand { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #4F46E5; font-weight: 700; }
  h1 { margin: 4px 0 0; font-size: 20px; font-weight: 700; color: #09090B; }
  .meta { font-size: 11px; color: #52525B; text-align: right; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 20px; }
  .kpi { border: 1px solid #E4E4E7; border-radius: 8px; padding: 10px 12px; background: #FAFAFA; }
  .kpi-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #52525B; font-weight: 600; }
  .kpi-val { font-size: 17px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 4px; color: #09090B; }
  .sheet { margin-top: 20px; page-break-inside: avoid; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #18181B; margin: 0 0 8px; border-left: 3px solid #4F46E5; padding-left: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  th { background: #F4F4F5; color: #18181B; text-align: left; padding: 7px 8px; border-bottom: 1px solid #D4D4D8; font-weight: 600; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; }
  td { padding: 6px 8px; border-bottom: 1px solid #E4E4E7; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .badge { display: inline-block; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; background: #EEF2FF; color: #4338CA; margin-right: 4px; }
  ul { padding-left: 18px; margin: 6px 0; font-size: 12px; }
  li { margin-bottom: 6px; }
  footer { margin-top: 28px; border-top: 1px solid #E4E4E7; padding-top: 8px; font-size: 10px; color: #71717A; display: flex; justify-content: space-between; }
  @media print { body { padding: 12px 16px; } }
</style>
</head>
<body>
  <header>
    <div>
      <div class="brand">PrimeCore ERP • PrimeBot Executive Report</div>
      <h1>${escapeHtml(dataset.title)}</h1>
      ${dataset.subtitle ? `<div style="font-size:12px;color:#52525B;margin-top:3px;">${escapeHtml(dataset.subtitle)}</div>` : ""}
    </div>
    <div class="meta">
      <div><strong>${escapeHtml(dataset.companyName ?? "PrimeCore Company")}</strong></div>
      ${dataset.companyTaxId ? `<div>Tax ID: ${escapeHtml(dataset.companyTaxId)}</div>` : ""}
      ${dataset.fiscalYear ? `<div>Fiscal Year: ${escapeHtml(dataset.fiscalYear)}</div>` : ""}
      <div>Generated: ${escapeHtml((dataset.generatedAt ?? new Date().toISOString()).slice(0, 19).replace("T", " "))} UTC</div>
    </div>
  </header>
  ${kpiHtml}
  ${sheetsHtml}
  ${advisoryHtml}
  <footer>
    <span>Generated by PrimeBot Autonomous ERP Analytics</span>
    <span>Confidential — ${escapeHtml(dataset.companyName ?? "")}</span>
  </footer>
</body>
</html>`;
}
