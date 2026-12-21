import { describe, expect, it, vi, afterEach } from "vitest";
import JSZip from "jszip";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthError } from "@/lib/auth/session";
import { RecordLockError } from "@/lib/governance/record-lock";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { computeEditLogEntryHash } from "@/lib/governance/edit-log";
import { decryptBackupPayload, encryptBackupPayload } from "@/lib/erp/backup-restore";
import { exportToCsv, exportToXlsx } from "@/lib/bot/exporter";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";
import { getEscapeStackDepth, pushEscapeHandler } from "@/lib/ui/escape-stack";
import { detectTwoSigmaSpikes } from "@/lib/erp/anomaly-forecast-engine";
import { buildDeferredRevenueSlices } from "@/lib/erp/subscription-service";

describe("Wave A1-A4 & C1 Hardening Invariants", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("Unified handleApiError HTTP & Sanitization Contract", () => {
    it("maps AuthError, RecordLockError (423), TenantOwnershipError (403), and ZodError (400)", async () => {
      const authRes = handleApiError(new AuthError("Authentication required", 401));
      expect(authRes.status).toBe(401);
      expect(await authRes.json()).toEqual({ error: "Authentication required" });

      const lockRes = handleApiError(new RecordLockError("Period April 2026 is CLOSED"));
      expect(lockRes.status).toBe(423);
      expect((await lockRes.json()).error).toContain("CLOSED");

      const tenantRes = handleApiError(new TenantOwnershipError("Cross-tenant access denied"));
      expect(tenantRes.status).toBe(403);
      expect((await tenantRes.json()).error).toBe("Cross-tenant access denied");

      const schema = z.object({ amount: z.string().min(1, "Amount is required") });
      let zodErr: unknown;
      try {
        schema.parse({ amount: "" });
      } catch (e) {
        zodErr = e;
      }
      const zodRes = handleApiError(zodErr);
      expect(zodRes.status).toBe(400);
      expect((await zodRes.json()).error).toBe("amount: Amount is required");
    });

    it("maps Prisma P2002 (409), P2025 (404), P2003 (409) and suppresses internal stack traces on 500", async () => {
      const p2002 = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "6.6.0",
        meta: { target: ["organizationId", "code"] },
      });
      const res2002 = handleApiError(p2002);
      expect(res2002.status).toBe(409);
      expect((await res2002.json()).error).toContain("organizationId, code");

      const p2025 = new Prisma.PrismaClientKnownRequestError("Record to update not found", {
        code: "P2025",
        clientVersion: "6.6.0",
      });
      const res2025 = handleApiError(p2025);
      expect(res2025.status).toBe(404);

      const p2003 = new Prisma.PrismaClientKnownRequestError("Foreign key constraint failed", {
        code: "P2003",
        clientVersion: "6.6.0",
      });
      const res2003 = handleApiError(p2003);
      expect(res2003.status).toBe(409);

      const internalErr = new Error("postgres://user:secret@db.internal:5432/prod\n    at Pool.query");
      const res500 = handleApiError(internalErr, "Failed to load ledger", 500);
      expect(res500.status).toBe(500);
      const body500 = await res500.json();
      expect(body500).toEqual({ error: "Failed to load ledger" });
      expect(JSON.stringify(body500)).not.toContain("secret");
      expect(JSON.stringify(body500)).not.toContain("at Pool.query");
    });
  });

  describe("MCA Rule 3(1) SHA-256 EditLog Hash Chaining", () => {
    it("produces deterministic 64-char SHA-256 hashes and detects any field tampering", () => {
      const base = {
        prevHash: "GENESIS",
        organizationId: "org_1",
        entityType: "Voucher",
        entityId: "vch_100",
        action: "POST",
        version: 1,
        actorId: "usr_1",
        reason: "Posted sales voucher",
        diff: { totalBaseDebit: { from: null, to: "11800.0000" } },
        recordedAt: "2026-12-20T10:00:00.000Z",
      };

      const hashA = computeEditLogEntryHash(base);
      const hashB = computeEditLogEntryHash({ ...base });
      expect(hashA).toMatch(/^[a-f0-9]{64}$/);
      expect(hashA).toBe(hashB);

      // Chained next entry depends on previous hash
      const nextHash = computeEditLogEntryHash({
        ...base,
        prevHash: hashA,
        version: 2,
        action: "CANCEL",
      });
      expect(nextHash).not.toBe(hashA);

      // Tampering with amount, actor, or previous hash breaks chain verification
      const tamperedAmount = computeEditLogEntryHash({
        ...base,
        diff: { totalBaseDebit: { from: null, to: "11801.0000" } },
      });
      const tamperedActor = computeEditLogEntryHash({ ...base, actorId: "usr_2" });
      expect(tamperedAmount).not.toBe(hashA);
      expect(tamperedActor).not.toBe(hashA);
    });
  });

  describe("In-Memory AES-256-GCM Backup Encryption & Decryption", () => {
    it("round-trips encrypted JSON snapshots with random IVs and rejects wrong keys or tampering", () => {
      const secret = "super-secret-backup-key-32-chars-minimum";
      const plaintext = JSON.stringify({
        schemaVersion: "2.0.0",
        data: { parties: [{ code: "CUST-01", name: "Acme Corp" }] },
      });

      const env1 = encryptBackupPayload(plaintext, secret);
      const env2 = encryptBackupPayload(plaintext, secret);

      expect(env1.encrypted).toBe(true);
      expect(env1.algorithm).toBe("aes-256-gcm");
      expect(env1.iv).not.toBe(env2.iv); // fresh random 96-bit IV every time
      expect(env1.ciphertext).not.toContain("Acme Corp");

      expect(decryptBackupPayload(env1, secret)).toBe(plaintext);

      // Wrong key must fail GCM authentication tag verification
      expect(() => decryptBackupPayload(env1, "wrong-secret-key")).toThrow();

      // Tampered ciphertext must fail authentication tag verification
      const flipped = Buffer.from(env1.ciphertext, "base64");
      flipped[0] = flipped[0] ^ 0xff;
      expect(() =>
        decryptBackupPayload({ ...env1, ciphertext: flipped.toString("base64") }, secret)
      ).toThrow();
    });
  });

  describe("Spreadsheet Formula-Injection Neutralization (CSV & XLSX)", () => {
    it("neutralizes =, +, @, tab, CR, and non-numeric - in both headers and cells while keeping negative numbers", async () => {
      const dataset = {
        title: "=HYPERLINK(\"http://evil.test\",\"Click\")",
        companyName: "PrimeCore Demo",
        generatedAt: "2026-12-20T12:00:00.000Z",
        sheets: [
          {
            name: "Audit",
            columns: [
              { key: "label", label: "=HEADER_INJECT" },
              { key: "amount", label: "Amount", format: "text" as const },
            ],
            rows: [
              { label: "=SUM(A1:A5)", amount: "-42.50" },
              { label: "+1+1", amount: "-12.5%" },
              { label: "@CMD('calc')", amount: "-CMD('calc')" },
              { label: "\tIndented", amount: "\rInjected" },
            ],
          },
        ],
      };

      const csv = exportToCsv(dataset);
      expect(csv).toContain("'=HEADER_INJECT");
      expect(csv).toContain("'=SUM(A1:A5)");
      expect(csv).toContain("'+1+1");
      expect(csv).toContain("'@CMD('calc')");
      expect(csv).toContain("'-CMD('calc')");
      expect(csv).toContain("'\tIndented");
      expect(csv).toContain("'\rInjected");
      // Normal negative numbers & percentages remain untouched (no leading apostrophe)
      expect(csv).toContain(",-42.50");
      expect(csv).toContain(",-12.5%");

      const xlsxBuf = await exportToXlsx(dataset);
      const zip = await JSZip.loadAsync(xlsxBuf);
      const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
      expect(sheetXml).toContain("&apos;=HEADER_INJECT");
      expect(sheetXml).toContain("&apos;=SUM(A1:A5)");
      expect(sheetXml).toContain("&apos;+1+1");
      expect(sheetXml).toContain("&apos;@CMD(&apos;calc&apos;)");
      expect(sheetXml).toContain("&apos;-CMD(&apos;calc&apos;)");
      expect(sheetXml).toContain(">-42.50<");
    });
  });

  describe("Shared UI Formatters (humanizeEnum & statusBadgeVariant)", () => {
    it("humanizes enums while preserving statutory acronyms and maps WCAG semantic badge variants", () => {
      expect(humanizeEnum("INDIA_GST")).toBe("India GST");
      expect(humanizeEnum("PARTIALLY_PAID")).toBe("Partially Paid");
      expect(humanizeEnum("THREE_WAY_MATCHED")).toBe("3-Way Matched");
      expect(humanizeEnum("IGST_RCM_TDS")).toBe("IGST RCM TDS");
      expect(humanizeEnum(null)).toBe("—");

      expect(statusBadgeVariant("POSTED")).toBe("success");
      expect(statusBadgeVariant("THREE_WAY_MATCHED")).toBe("success");
      expect(statusBadgeVariant("PENDING_APPROVAL")).toBe("warning");
      expect(statusBadgeVariant("PARTIALLY_PAID")).toBe("warning");
      expect(statusBadgeVariant("CANCELLED")).toBe("destructive");
      expect(statusBadgeVariant("OVERDUE")).toBe("destructive");
      expect(statusBadgeVariant("ARCHIVED")).toBe("secondary");
      expect(statusBadgeVariant("CUSTOM_UNKNOWN")).toBe("outline");
    });
  });

  describe("Global Escape Key LIFO Priority Stack", () => {
    it("dismisses highest-priority overlays first and breaks equal-priority ties in LIFO order", () => {
      const listeners: Array<(e: KeyboardEvent) => void> = [];
      const mockWindow = {
        addEventListener: (_type: string, fn: (e: KeyboardEvent) => void) => {
          listeners.push(fn);
        },
        removeEventListener: (_type: string, fn: (e: KeyboardEvent) => void) => {
          const idx = listeners.indexOf(fn);
          if (idx !== -1) listeners.splice(idx, 1);
        },
      };

      const prevWindow = (globalThis as unknown as { window?: unknown }).window;
      (globalThis as unknown as { window: unknown }).window = mockWindow;

      const order: string[] = [];
      try {
        const unregDrawer = pushEscapeHandler(() => {
          order.push("drawer-40");
          unregDrawer();
        }, 40);
        const unregModalA = pushEscapeHandler(() => {
          order.push("modal-50-A");
          unregModalA();
        }, 50);
        const unregModalB = pushEscapeHandler(() => {
          order.push("modal-50-B");
          unregModalB();
        }, 50);
        const unregAltC = pushEscapeHandler(() => {
          order.push("altC-60");
          unregAltC();
        }, 60);

        expect(getEscapeStackDepth()).toBe(4);
        expect(listeners.length).toBe(1);

        const fireEscape = () => {
          const evt: {
            key: string;
            defaultPrevented: boolean;
            preventDefault: () => void;
            stopImmediatePropagation: ReturnType<typeof vi.fn>;
          } = {
            key: "Escape",
            defaultPrevented: false,
            preventDefault() {
              evt.defaultPrevented = true;
            },
            stopImmediatePropagation: vi.fn(),
          };
          listeners[0]?.(evt as unknown as KeyboardEvent);
        };

        fireEscape(); // 60 wins
        fireEscape(); // 50-B wins (LIFO tie-break over 50-A)
        fireEscape(); // 50-A wins
        fireEscape(); // 40 wins

        expect(order).toEqual(["altC-60", "modal-50-B", "modal-50-A", "drawer-40"]);
        expect(getEscapeStackDepth()).toBe(0);
        expect(listeners.length).toBe(0);
      } finally {
        if (prevWindow === undefined) {
          delete (globalThis as unknown as { window?: unknown }).window;
        } else {
          (globalThis as unknown as { window: unknown }).window = prevWindow;
        }
      }
    });
  });

  describe("Decimal.js Financial Statistics & Deferred Revenue Slices", () => {
    it("detects >2-sigma spikes using decimal.js and reconciles odd deferred revenue slices to the exact penny", () => {
      const spikes = detectTwoSigmaSpikes([
        { id: "1", label: "Rent", amount: "1000.00" },
        { id: "2", label: "Rent", amount: "1000.00" },
        { id: "3", label: "Rent", amount: "1000.00" },
        { id: "4", label: "Rent", amount: "1000.00" },
        { id: "5", label: "Rent", amount: "1000.00" },
        { id: "6", label: "Outlier", amount: "25000.00" },
      ]);
      expect(spikes).toHaveLength(1);
      expect(spikes[0]?.id).toBe("6");
      expect(spikes[0]?.amount).toBe("25000.00");

      const slices = buildDeferredRevenueSlices("1000.00", 3, new Date("2026-04-01T00:00:00Z"));
      expect(slices.map((s) => s.amount)).toEqual(["333.33", "333.33", "333.34"]);
    });
  });
});
