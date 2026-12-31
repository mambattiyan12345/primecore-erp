import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import {
  ELECTRONIC_SIGNATURE_DISCLOSURE,
  type SignAuditEvent,
} from "@/lib/suites/finance-commerce-service";
import { formatDateTimeShort, humanizeEnum } from "@/lib/ui/formatters";

export const dynamic = "force-dynamic";

interface TemplatePrefs {
  headerNote?: string;
  footerNote?: string;
}

function AccessDenied({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-6 text-zinc-950">
      <div className="w-full max-w-md rounded-lg border border-zinc-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto mb-2 inline-flex rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-700">
          403 Forbidden
        </div>
        <h1 className="text-base font-semibold text-zinc-950">Access Denied</h1>
        <p className="mt-1.5 text-xs text-zinc-600">{message}</p>
        <Link
          href="/finance/sign"
          className="mt-4 inline-flex h-8 items-center rounded-md border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
        >
          Back to Sign
        </Link>
      </div>
    </div>
  );
}

export default async function PrintSignCertificatePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "sign:operate")) {
    return (
      <AccessDenied message="Your role does not have permission to view electronic signature certificates." />
    );
  }

  const { id } = await params;
  const envelope = await prisma.signEnvelope.findFirst({
    where: { id, organizationId: session.organizationId },
    include: {
      organization: true,
      documentFile: { select: { fileName: true, mimeType: true } },
      recipients: { orderBy: { routingOrder: "asc" } },
    },
  });

  if (!envelope) notFound();

  const prefs = (envelope.organization.templatePrefsJson ?? {}) as TemplatePrefs;
  const fields =
    envelope.fieldsJson &&
    typeof envelope.fieldsJson === "object" &&
    !Array.isArray(envelope.fieldsJson)
      ? (envelope.fieldsJson as Record<string, unknown>)
      : {};
  const auditTrail: SignAuditEvent[] = Array.isArray(envelope.auditTrailJson)
    ? (envelope.auditTrailJson as unknown as SignAuditEvent[])
    : [];

  return (
    <PrintShell
      companyName={envelope.organization.legalName ?? envelope.organization.name}
      companySubtitle={
        <>
          {envelope.organization.gstin && <div>Tax ID / GSTIN: {envelope.organization.gstin}</div>}
          <div>Electronic Signature Audit &amp; Completion Certificate</div>
        </>
      }
      headerNote={prefs.headerNote ?? null}
      footerNote={prefs.footerNote ?? null}
      documentTitle="E-SIGNATURE CERTIFICATE"
      documentNumber={envelope.envelopeNumber}
      documentMeta={
        <>
          <div>Status: {humanizeEnum(envelope.status)}</div>
          <div>Routing: {humanizeEnum(envelope.signingOrder)}</div>
          <div>
            Sealed:{" "}
            {formatDateTimeShort(envelope.completedAt ?? envelope.updatedAt)}
          </div>
        </>
      }
      watermark={
        envelope.status === "VOIDED"
          ? "VOIDED"
          : envelope.status === "DECLINED"
          ? "DECLINED"
          : envelope.status === "DRAFT"
          ? "DRAFT"
          : null
      }
      backHref="/finance/sign"
      backLabel="Back to Sign"
      printLabel="Print / Save Certificate PDF"
      statutoryFooter={
        <div className="space-y-1.5 text-[10px] leading-relaxed text-zinc-600">
          <div className="font-semibold uppercase tracking-wider text-zinc-800">
            Statutory Electronic Signature Disclosure (IT Act, 2000 Sec 3A / US ESIGN)
          </div>
          <p>{ELECTRONIC_SIGNATURE_DISCLOSURE}</p>
        </div>
      }
    >
      {/* Envelope Summary & Cryptographic Fingerprint */}
      <section className="rounded-md border border-zinc-300 bg-zinc-50 p-4 space-y-2">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Document Title
            </div>
            <div className="text-sm font-semibold text-zinc-950">{envelope.title}</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Linked Record / File
            </div>
            <div className="text-xs text-zinc-800">
              {envelope.documentFile?.fileName ??
                (envelope.sourceEntityType
                  ? `${humanizeEnum(envelope.sourceEntityType)} (${envelope.sourceEntityId ?? "—"})`
                  : "Standalone Electronic Agreement")}
            </div>
          </div>
        </div>
        <div className="border-t border-zinc-200 pt-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Tamper-Evident SHA-256 Document Fingerprint
          </div>
          <div className="mt-0.5 break-all font-mono text-[11px] font-medium text-zinc-950">
            {envelope.documentSha256}
          </div>
        </div>
        {typeof fields.documentSummary === "string" && fields.documentSummary.trim() && (
          <div className="border-t border-zinc-200 pt-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Agreement Summary
            </div>
            <p className="mt-0.5 whitespace-pre-wrap text-xs text-zinc-800">
              {fields.documentSummary}
            </p>
          </div>
        )}
      </section>

      {/* Signer Roster */}
      <section className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-800">
          Signer Verification Roster
        </h2>
        <div className="overflow-x-auto rounded-md border border-zinc-300">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-300 bg-zinc-100 text-[10px] uppercase tracking-wider text-zinc-700">
              <tr>
                <th className="px-3 py-2">Order</th>
                <th className="px-3 py-2">Recipient</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Timestamp &amp; IP</th>
                <th className="px-3 py-2">Signature / Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {envelope.recipients.map((r) => {
                const sigData =
                  r.signatureDataJson &&
                  typeof r.signatureDataJson === "object" &&
                  !Array.isArray(r.signatureDataJson)
                    ? (r.signatureDataJson as Record<string, unknown>)
                    : {};
                return (
                  <tr key={r.id}>
                    <td className="px-3 py-2 font-mono tabular-nums">#{r.routingOrder}</td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-zinc-950">{r.name}</div>
                      <div className="font-mono text-[10px] text-zinc-600">{r.email}</div>
                    </td>
                    <td className="px-3 py-2">{humanizeEnum(r.role)}</td>
                    <td className="px-3 py-2 font-semibold">{humanizeEnum(r.status)}</td>
                    <td className="px-3 py-2 tabular-nums text-zinc-700">
                      <div>{r.signedAt ? formatDateTimeShort(r.signedAt) : "—"}</div>
                      {r.signerIp && (
                        <div className="font-mono text-[10px] text-zinc-500">IP: {r.signerIp}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {typeof sigData.typedSignature === "string" && (
                        <div className="font-serif text-sm italic text-zinc-950">
                          {sigData.typedSignature}
                        </div>
                      )}
                      {typeof sigData.signatureHash === "string" && (
                        <div className="font-mono text-[9px] text-zinc-500">
                          {sigData.signatureHash.slice(0, 20)}…
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Immutable Audit Trail */}
      <section className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-800">
          Immutable Chronological Audit Trail
        </h2>
        <div className="overflow-x-auto rounded-md border border-zinc-300">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-300 bg-zinc-100 text-[10px] uppercase tracking-wider text-zinc-700">
              <tr>
                <th className="px-3 py-2">Timestamp</th>
                <th className="px-3 py-2">Event</th>
                <th className="px-3 py-2">Actor</th>
                <th className="px-3 py-2">Details &amp; Digest</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {auditTrail.map((ev, idx) => (
                <tr key={idx}>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[10px] tabular-nums text-zinc-600">
                    {formatDateTimeShort(ev.timestamp)}
                  </td>
                  <td className="px-3 py-2 font-semibold">{humanizeEnum(ev.event)}</td>
                  <td className="px-3 py-2 text-zinc-800">{ev.actor}</td>
                  <td className="px-3 py-2 text-zinc-700">
                    <div>{ev.details ?? "—"}</div>
                    {ev.digest && (
                      <div className="font-mono text-[9px] text-zinc-500">
                        SHA-256: {ev.digest.slice(0, 24)}…
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </PrintShell>
  );
}
