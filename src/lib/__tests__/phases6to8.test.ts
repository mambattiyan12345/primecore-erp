import { describe, expect, it } from "vitest";
import { parseBankStatementCsv } from "@/lib/erp/banking-reconciliation";
import { parseTallyExport } from "@/lib/importers/tally-xml-json";
import { parseZohoPartiesCsv } from "@/lib/importers/zoho-csv";
import { deterministicParseDocumentText } from "@/lib/importers/ai-doc-parser";

describe("Phases 6-8 Banking, Importers & Free Fallback Doc Parser", () => {
  it("parses bank statement CSV rows accurately", () => {
    const csv = [
      "Date,Description,Reference,Debit,Credit",
      "2026-12-16,NEFT Receipt,UTR123,0,50000.00",
      "2026-12-16,Bank Fee,CHG01,118.00,0",
    ].join("\n");

    const rows = parseBankStatementCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0].creditAmount).toBe("50000.0000");
    expect(rows[1].debitAmount).toBe("118.0000");
  });

  it("parses TallyPrime XML vouchers into balanced entries", () => {
    const xml = `
      <ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>
        <VOUCHER VCHTYPE="Journal">
          <DATE>20261216</DATE>
          <VOUCHERNUMBER>JV-101</VOUCHERNUMBER>
          <NARRATION>Opening adjustment</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Cash-in-Hand</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-10000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Equity Share Capital</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>10000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>
    `;
    const vouchers = parseTallyExport(xml);
    expect(vouchers).toHaveLength(1);
    expect(vouchers[0].postingDate).toBe("2026-12-16");
    expect(vouchers[0].entries[0]).toEqual({
      ledgerName: "Cash-in-Hand",
      amount: "10000.00",
      isDebit: true,
    });
    expect(vouchers[0].entries[1].isDebit).toBe(false);
  });

  it("parses Zoho ERP/Books CSV parties", () => {
    const csv = "Name,Type,Email,TaxId,Currency\nGlobal Tech,Customer,ap@global.test,27AAACX1111F1Z1,INR\nSteel Co,Vendor,sales@steel.test,,INR";
    const rows = parseZohoPartiesCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0].partyType).toBe("CUSTOMER");
    expect(rows[1].partyType).toBe("VENDOR");
  });

  it("extracts invoice/bill fields offline without GEMINI_API_KEY", () => {
    const raw =
      "Acme Supplies\nGSTIN: 27AABCA1234F1Z5\nInvoice No: INV-8841\nDate: 2026-12-16\nTax: 1800.00\nGrand Total: 11800.00";
    const parsed = deterministicParseDocumentText(raw);
    expect(parsed.mode).toBe("DETERMINISTIC_FALLBACK");
    expect(parsed.taxId).toBe("27AABCA1234F1Z5");
    expect(parsed.documentNumber).toBe("INV-8841");
    expect(parsed.taxTotal).toBe("1800.00");
    expect(parsed.grandTotal).toBe("11800.00");
    expect(parsed.subtotal).toBe("10000.00");
  });
});
