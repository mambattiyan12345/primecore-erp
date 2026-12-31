import { describe, expect, it } from "vitest";
import { formatCompactCurrency } from "@/lib/decimal";
import {
  isAltKeyShortcut,
  isCalculatorShortcut,
  isCtrlKeyShortcut,
  isNavItemActive,
} from "@/lib/ui/nav-utils";
import { humanizeEnum } from "@/lib/utils";
import fs from "fs";
import path from "path";

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sn = s / 100;
  const ln = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))];
}

function luminance([r, g, b]: [number, number, number]): number {
  const [R, G, B] = [r, g, b].map((v) => {
    const n = v / 255;
    return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrastRatio(hslA: [number, number, number], hslB: [number, number, number]): number {
  const l1 = luminance(hslToRgb(...hslA));
  const l2 = luminance(hslToRgb(...hslB));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseHslTokens(block: string): Record<string, [number, number, number]> {
  const tokens: Record<string, [number, number, number]> = {};
  const re = /(--[a-z-]+):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    tokens[m[1]] = [Number(m[2]), Number(m[3]), Number(m[4])];
  }
  return tokens;
}

function collectFiles(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

describe("formatCompactCurrency", () => {
  it("formats Indian Rupee values in K, L, and Cr compact units", () => {
    expect(formatCompactCurrency(0, "INR")).toBe("₹0");
    expect(formatCompactCurrency(850, "INR")).toBe("₹850");
    expect(formatCompactCurrency(12500, "INR")).toBe("₹12.5K");
    expect(formatCompactCurrency(2000000, "INR")).toBe("₹20L");
    expect(formatCompactCurrency(12500000, "INR")).toBe("₹1.3Cr");
    expect(formatCompactCurrency(-6000000, "INR")).toBe("-₹60L");
  });

  it("handles rounding rollovers and avoids negative zero", () => {
    expect(formatCompactCurrency(-0.4, "INR")).toBe("₹0");
    expect(formatCompactCurrency(-0.4, "USD")).toBe("$0");
    expect(formatCompactCurrency(999.9, "INR")).toBe("₹1K");
    expect(formatCompactCurrency(99995, "INR")).toBe("₹1L");
    expect(formatCompactCurrency(9999990, "INR")).toBe("₹1Cr");
    expect(formatCompactCurrency(999950, "USD")).toBe("$1M");
    expect(formatCompactCurrency(999.9, "USD")).toBe("$1K");
  });

  it("formats USD/GBP/EUR and fallback currency codes cleanly", () => {
    expect(formatCompactCurrency(40000, "USD")).toBe("$40K");
    expect(formatCompactCurrency(1500000, "USD")).toBe("$1.5M");
    expect(formatCompactCurrency(-2500000000, "USD")).toBe("-$2.5B");
    expect(formatCompactCurrency(5000, "GBP")).toBe("£5K");
    expect(formatCompactCurrency(5000, "EUR")).toBe("€5K");
    expect(formatCompactCurrency(null, "INR")).toBe("₹0");
    expect(formatCompactCurrency("", "USD")).toBe("$0");
    expect(formatCompactCurrency(12000, "JPY")).toBe("JPY 12K");
  });
});

describe("isNavItemActive", () => {
  it("matches exact routes and strips query strings without false sibling matches", () => {
    expect(isNavItemActive("/dashboard", "/dashboard")).toBe(true);
    expect(isNavItemActive("/dashboard/", "/dashboard")).toBe(true);
    expect(isNavItemActive("/reports/suite", "/reports/suite?report=statistics")).toBe(true);
    expect(isNavItemActive("/accounting/vouchers/new", "/accounting/vouchers")).toBe(false);
    expect(isNavItemActive("/accounting/vouchers/new", "/accounting/vouchers/new")).toBe(true);
    expect(isNavItemActive("/accounting/vouchers", "/accounting/vouchers/new")).toBe(false);
  });
});

describe("isAltKeyShortcut", () => {
  it("matches Alt+A across Windows/Linux key and macOS Option+A code fallback", () => {
    expect(isAltKeyShortcut({ altKey: true, key: "a", code: "KeyA" }, "a")).toBe(true);
    expect(isAltKeyShortcut({ altKey: true, key: "A", code: "KeyA" }, "a")).toBe(true);
    expect(isAltKeyShortcut({ altKey: true, key: "å", code: "KeyA" }, "a")).toBe(true);
    expect(isAltKeyShortcut({ altKey: false, key: "a", code: "KeyA" }, "a")).toBe(false);
    expect(isAltKeyShortcut({ altKey: true, ctrlKey: true, key: "a", code: "KeyA" }, "a")).toBe(false);
    expect(isAltKeyShortcut({ altKey: true, metaKey: true, key: "a", code: "KeyA" }, "a")).toBe(false);
    expect(isAltKeyShortcut({ altKey: true, key: "g", code: "KeyG" }, "a")).toBe(false);
    expect(isAltKeyShortcut({ altKey: true, code: "KeyA" }, "a")).toBe(true);
    expect(isAltKeyShortcut({ altKey: true }, "a")).toBe(false);
  });
});

describe("humanizeEnum", () => {
  it("formats UPPER_SNAKE_CASE accounting & tax enums cleanly", () => {
    expect(humanizeEnum("INPUT_TAX")).toBe("Input Tax");
    expect(humanizeEnum("OUTPUT_TAX")).toBe("Output Tax");
    expect(humanizeEnum("REVERSE_CHARGE")).toBe("Reverse Charge");
    expect(humanizeEnum("ASSET")).toBe("Asset");
    expect(humanizeEnum("CREDIT_NOTE")).toBe("Credit Note");
  });

  it("preserves tax/accounting acronyms, alphanumeric codes, and mixed-separator inputs", () => {
    expect(humanizeEnum("GST_INPUT")).toBe("GST Input");
    expect(humanizeEnum("IGST_OUTPUT")).toBe("IGST Output");
    expect(humanizeEnum("RCM_INPUT")).toBe("RCM Input");
    expect(humanizeEnum("VAT")).toBe("VAT");
    expect(humanizeEnum("GST-18")).toBe("GST-18");
    expect(humanizeEnum("TDS-194J")).toBe("TDS-194J");
    expect(humanizeEnum("TDS_194J")).toBe("TDS 194J");
    expect(humanizeEnum("INPUT_GST-18")).toBe("Input GST-18");
    expect(humanizeEnum("NON-GST")).toBe("Non-GST");
    expect(humanizeEnum("INTER-STATE")).toBe("Inter-State");
    expect(humanizeEnum("Input GST")).toBe("Input GST");
    expect(humanizeEnum("Exempt Supply")).toBe("Exempt Supply");
  });

  it("handles empty, whitespace, null, undefined, and redundant underscores safely", () => {
    expect(humanizeEnum("")).toBe("");
    expect(humanizeEnum("   ")).toBe("");
    expect(humanizeEnum("___")).toBe("");
    expect(humanizeEnum(null)).toBe("");
    expect(humanizeEnum(undefined)).toBe("");
    expect(humanizeEnum("  __input__tax__  ")).toBe("Input Tax");
  });
});

describe("PrimeCore UI/UX design system & WCAG AA invariants", () => {
  it("meets WCAG AA (>= 4.5:1) across all Light and Dark color token pairs in globals.css", () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), "src/app/globals.css"), "utf8");
    const rootMatch = css.match(/:root\s*\{([\s\S]*?)\n  \}/);
    const darkMatch = css.match(/\.dark\s*\{([\s\S]*?)\n  \}/);
    expect(rootMatch).not.toBeNull();
    expect(darkMatch).not.toBeNull();

    const light = parseHslTokens(rootMatch![1]);
    const dark = parseHslTokens(darkMatch![1]);

    // Light mode AA checks
    expect(contrastRatio(light["--primary"], light["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light["--primary-text"], light["--card"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light["--destructive"], light["--destructive-foreground"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light["--success"], light["--success-foreground"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light["--warning"], light["--warning-foreground"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light["--foreground"], light["--background"])).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio(light["--muted-foreground"], light["--muted"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light["--popover-foreground"], light["--popover"])).toBeGreaterThanOrEqual(7.0);

    // Dark mode AA checks
    expect(contrastRatio(dark["--primary"], dark["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark["--primary-text"], dark["--card"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark["--primary-text"], dark["--muted"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark["--destructive"], dark["--destructive-foreground"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark["--success"], dark["--card"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark["--warning"], dark["--card"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark["--foreground"], dark["--background"])).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio(dark["--muted-foreground"], dark["--muted"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark["--popover-foreground"], dark["--popover"])).toBeGreaterThanOrEqual(7.0);
  });

  it("has a valid workspace Antigravity UI/UX skill with YAML frontmatter", () => {
    const skillPath = path.resolve(
      process.cwd(),
      ".agents/skills/primecore-ui-ux/SKILL.md"
    );
    const content = fs.readFileSync(skillPath, "utf8");
    expect(content.startsWith("---")).toBe(true);
    expect(content).toContain("name: primecore-ui-ux");
    expect(content).toContain("description:");
  });

  it("contains zero exposed Phase N roadmap labels, legacy #0b4f6c teal, or invalid Tailwind v3 classes", () => {
    const uiFiles = [
      ...collectFiles(path.resolve(process.cwd(), "src/app"), [".tsx"]),
      ...collectFiles(path.resolve(process.cwd(), "src/components"), [".tsx"]),
    ];
    for (const file of uiFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `${file} contains Phase N label`).not.toMatch(/Phase [1-9]/);
      expect(content, `${file} contains legacy #0b4f6c`).not.toContain("#0b4f6c");
      expect(content, `${file} contains invalid Tailwind v3 class shadow-xs`).not.toMatch(/\bshadow-xs\b/);
      expect(content, `${file} contains invalid class py-0.2`).not.toMatch(/\bpy-0\.2\b/);
      expect(content, `${file} contains invalid Tailwind v3 opacity bg-primary/12`).not.toContain("bg-primary/12");
    }
  });

  it("matches Ctrl+N and Alt+N for Calculator while rejecting Ctrl+Shift+N / Ctrl+Alt+N / Meta+N", () => {
    expect(isCtrlKeyShortcut({ ctrlKey: true, key: "n", code: "KeyN" }, "n")).toBe(true);
    expect(isCtrlKeyShortcut({ ctrlKey: true, shiftKey: true, key: "N", code: "KeyN" }, "n")).toBe(false);
    expect(isCtrlKeyShortcut({ ctrlKey: true, altKey: true, key: "n", code: "KeyN" }, "n")).toBe(false);
    expect(isCtrlKeyShortcut({ ctrlKey: false, metaKey: true, key: "n", code: "KeyN" }, "n")).toBe(false);

    expect(isCalculatorShortcut({ ctrlKey: true, altKey: false, key: "n", code: "KeyN" })).toBe(true);
    expect(isCalculatorShortcut({ ctrlKey: false, altKey: true, key: "n", code: "KeyN" })).toBe(true);
    expect(isCalculatorShortcut({ ctrlKey: false, altKey: true, key: "˜", code: "KeyN" })).toBe(true);
    expect(isCalculatorShortcut({ ctrlKey: true, altKey: false, shiftKey: true, key: "N", code: "KeyN" })).toBe(false);
    expect(isCalculatorShortcut({ ctrlKey: false, altKey: false, key: "n", code: "KeyN" })).toBe(false);
  });

  it("guards TopBar Sign Out with a confirmation warning modal and wires Ctrl+N Keyboard Lock in PowerCommandBar", () => {
    const topBarSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/layout/TopBar.tsx"),
      "utf8"
    );
    expect(topBarSrc).toContain("Sign out of PrimeCore ERP?");
    expect(topBarSrc).toContain("setSignOutConfirmOpen(true)");
    expect(topBarSrc).toContain("Cancel");
    expect(topBarSrc).toContain("handleConfirmLogout");
    expect(topBarSrc).not.toContain("onClick={handleLogout}");

    const cmdBarSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/layout/PowerCommandBar.tsx"),
      "utf8"
    );
    expect(cmdBarSrc).toContain("isCalculatorShortcut(e)");
    expect(cmdBarSrc).toContain("acquireCtrlNKeyboardLock");
    expect(cmdBarSrc).toContain("stopImmediatePropagation");
  });
});
