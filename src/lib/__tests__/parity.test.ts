import { describe, expect, it } from "vitest";
import { TALLY_28_GROUPS } from "@/lib/accounting/chart-of-accounts";
import { computeRealizedForexDiff } from "@/lib/accounting/realized-forex";
import { computeManufacturingUnitCost } from "@/lib/erp/production-service";
import { detectTwoSigmaSpikes } from "@/lib/erp/anomaly-forecast-engine";
import { parseTallyBundle } from "@/lib/importers/tally-xml-json";
import { formatMoneyByRegime } from "@/lib/decimal";

describe("Master Build Parity Verification", () => {
  it("provides all 28 TallyPrime hierarchical account groups", () => {
    expect(TALLY_28_GROUPS).toHaveLength(28);
  });

  it("computes Realized Forex Gain on $1,000 USD @ 83 settled @ 85", () => {
    const res = computeRealizedForexDiff({
      side: "AR",
      foreignAmount: "1000.00",
      bookingRate: "83",
      settlementRate: "85",
    });
    expect(res.bookingBaseTotal).toBe("83000.00");
    expect(res.settlementBaseTotal).toBe("85000.00");
    expect(res.realizedDiff).toBe("2000.00");
  });

  it("calculates Manufacturing Effective Unit Cost with Scrap Recovery credit", () => {
    const res = computeManufacturingUnitCost({
      materialCost: "10000.00",
      laborOverheadCost: "2500.00",
      scrapRecoveryValue: "500.00",
      goodOutputQty: "10",
    });
    expect(res.netFinishedCost).toBe("12000.00");
    expect(res.effectiveUnitCost).toBe("1200.0000");
  });

  it("flags statistical >2-sigma expense spikes", () => {
    const spikes = detectTwoSigmaSpikes([
      { id: "1", label: "Rent", amount: "1000" },
      { id: "2", label: "Power", amount: "1100" },
      { id: "3", label: "Internet", amount: "950" },
      { id: "4", label: "Travel", amount: "1050" },
      { id: "5", label: "Water", amount: "1000" },
      { id: "6", label: "Office", amount: "980" },
      { id: "7", label: "Spike", amount: "15000" },
    ]);
    expect(spikes.map((s) => s.id)).toEqual(["7"]);
  });

  it("parses Tally XML GROUP, LEDGER, and VOUCHER nodes via fast-xml-parser", () => {
    const xml = `
      <ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>
        <GROUP NAME="Special Reserves"><PARENT>Capital Account</PARENT></GROUP>
        <LEDGER NAME="HDFC Bank"><PARENT>Bank Accounts</PARENT></LEDGER>
        <VOUCHER VCHTYPE="Receipt">
          <DATE>20261216</DATE>
          <VOUCHERNUMBER>RV-1</VOUCHERNUMBER>
          <ALLLEDGERENTRIES.LIST><LEDGERNAME>HDFC Bank</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-5000</AMOUNT></ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST><LEDGERNAME>Capital</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>5000</AMOUNT></ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>
    `;
    const bundle = parseTallyBundle(xml);
    expect(bundle.groups).toHaveLength(1);
    expect(bundle.ledgers).toHaveLength(1);
    expect(bundle.vouchers).toHaveLength(1);
  });

  it("formats Indian vs Western currency numbering by regime", () => {
    expect(formatMoneyByRegime("1234567.89", "INDIA_GST", "INR")).toContain("12,34,567.89");
    expect(formatMoneyByRegime("1234567.89", "US_SALES_TAX", "USD")).toContain("1,234,567.89");
  });
});
