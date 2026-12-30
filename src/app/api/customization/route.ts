import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertActiveOrganizationForMutation, AuthError, requireSession } from "@/lib/auth/session";
import { recordEditLog } from "@/lib/governance/edit-log";

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata IMDS
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // multicast & reserved/broadcast
  return false;
}

function isBlockedIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host.includes(":")) return false;
  const normalized = host.split("%")[0]; // strip zone index if any
  if (normalized === "::" || normalized === "::1" || /^0*:0*:0*:0*:0*:0*:0*:0*[01]$/.test(normalized)) {
    return true;
  }
  // ULA fc00::/7 (fc.. / fd..)
  if (/^f[cd][0-9a-f]{2}:/.test(normalized) || /^f[cd][0-9a-f]{0,2}$/.test(normalized)) {
    return true;
  }
  // Link-local fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) {
    return true;
  }
  // Multicast ff00::/8
  if (/^ff[0-9a-f]{2}:/.test(normalized)) {
    return true;
  }
  // IPv4-mapped IPv6 ::ffff:a.b.c.d or ::ffff:xxxx:yyyy
  const mappedDotted = normalized.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mappedDotted) {
    return isBlockedIpv4(mappedDotted[1]);
  }
  const mappedHex = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedIpv4(ipv4);
  }
  return false;
}

function assertSafeWebhookTargetUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid webhook targetUrl format.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Webhook targetUrl must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Webhook targetUrl must not contain embedded credentials.");
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const unbracketed = host.replace(/^\[|\]$/g, "");

  if (
    !unbracketed ||
    unbracketed === "localhost" ||
    unbracketed.endsWith(".localhost") ||
    unbracketed.endsWith(".local") ||
    unbracketed.endsWith(".internal") ||
    unbracketed.endsWith(".home.arpa") ||
    unbracketed === "metadata" ||
    unbracketed === "metadata.google.internal" ||
    unbracketed === "instance-data"
  ) {
    throw new Error("Webhook targetUrl cannot point to localhost, internal, or cloud metadata hosts.");
  }

  if (isBlockedIpv4(unbracketed) || isBlockedIpv6(host)) {
    throw new Error("Webhook targetUrl cannot target loopback, private, link-local, or reserved IP ranges.");
  }

  return parsed.toString();
}

export async function GET() {
  try {
    const session = await requireSession("org:manage");
    const [customFields, reportingTags, workflowRules, webhooks] = await Promise.all([
      prisma.customFieldDef.findMany({ where: { organizationId: session.organizationId }, orderBy: { createdAt: "desc" } }),
      prisma.reportingTag.findMany({ where: { organizationId: session.organizationId }, orderBy: { name: "asc" } }),
      prisma.workflowRule.findMany({ where: { organizationId: session.organizationId }, orderBy: { createdAt: "desc" } }),
      prisma.webhookEndpoint.findMany({ where: { organizationId: session.organizationId }, orderBy: { createdAt: "desc" } }),
    ]);
    return NextResponse.json({ customFields, reportingTags, workflowRules, webhooks });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load customization settings" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("org:manage");
    assertActiveOrganizationForMutation(session.organizationStatus, "Customization writes");
    const body = await req.json();

    if (body.kind === "CUSTOM_FIELD") {
      const schema = z.object({
        moduleName: z.string().min(2),
        fieldKey: z.string().min(2),
        label: z.string().min(2),
        fieldType: z.enum(["TEXT", "NUMBER", "DATE", "SELECT"]).default("TEXT"),
        optionsCsv: z.string().optional(),
        isRequired: z.boolean().default(false),
      });
      const input = schema.parse(body);
      const optionsJson = input.optionsCsv
        ? input.optionsCsv.split(",").map((s) => s.trim()).filter(Boolean)
        : null;
      const customField = await prisma.customFieldDef.create({
        data: {
          organizationId: session.organizationId,
          moduleName: input.moduleName,
          fieldKey: input.fieldKey.trim().toLowerCase().replace(/\s+/g, "_"),
          label: input.label.trim(),
          fieldType: input.fieldType,
          optionsJson: optionsJson ? (optionsJson as Prisma.InputJsonValue) : undefined,
          isRequired: input.isRequired,
        },
      });
      return NextResponse.json({ customField }, { status: 201 });
    }

    if (body.kind === "REPORTING_TAG") {
      const schema = z.object({ name: z.string().min(2), valuesCsv: z.string().min(1) });
      const input = schema.parse(body);
      const valuesJson = input.valuesCsv.split(",").map((s) => s.trim()).filter(Boolean);
      const reportingTag = await prisma.reportingTag.create({
        data: {
          organizationId: session.organizationId,
          name: input.name.trim(),
          valuesJson: valuesJson as Prisma.InputJsonValue,
        },
      });
      return NextResponse.json({ reportingTag }, { status: 201 });
    }

    if (body.kind === "WORKFLOW_RULE") {
      const schema = z.object({
        name: z.string().min(2),
        moduleName: z.string().min(2),
        triggerEvent: z.string().min(2),
        conditionField: z.string().default("grandTotal"),
        conditionThreshold: z.string().default("50000"),
        actionType: z.string().min(2),
        actionTarget: z.string().default("APPROVER_ALERT"),
      });
      const input = schema.parse(body);
      const workflowRule = await prisma.workflowRule.create({
        data: {
          organizationId: session.organizationId,
          name: input.name.trim(),
          moduleName: input.moduleName,
          triggerEvent: input.triggerEvent,
          conditionJson: { field: input.conditionField, gte: input.conditionThreshold } as Prisma.InputJsonValue,
          actionType: input.actionType,
          actionConfig: { target: input.actionTarget } as Prisma.InputJsonValue,
        },
      });
      return NextResponse.json({ workflowRule }, { status: 201 });
    }

    if (body.kind === "WEBHOOK") {
      const schema = z.object({
        name: z.string().min(2),
        eventName: z.string().min(2),
        targetUrl: z.string().url(),
      });
      const input = schema.parse(body);
      const safeTargetUrl = assertSafeWebhookTargetUrl(input.targetUrl);
      const webhook = await prisma.$transaction(async (tx) => {
        const created = await tx.webhookEndpoint.create({
          data: {
            organizationId: session.organizationId,
            name: input.name.trim(),
            eventName: input.eventName.trim(),
            targetUrl: safeTargetUrl,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebhookEndpoint",
            entityId: created.id,
            action: "CREATE",
            nextJson: {
              name: created.name,
              eventName: created.eventName,
              targetUrl: created.targetUrl,
            },
            reason: `Registered HTTPS webhook "${created.name}"`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ webhook }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported customization kind" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Customization action failed" },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("org:manage");
    assertActiveOrganizationForMutation(session.organizationStatus, "Customization updates");
    const { kind, id, isActive } = z
      .object({
        kind: z.enum(["WORKFLOW_RULE", "WEBHOOK", "REPORTING_TAG"]),
        id: z.string().min(1),
        isActive: z.boolean(),
      })
      .parse(await req.json());

    if (kind === "WORKFLOW_RULE") {
      await prisma.workflowRule.update({ where: { id, organizationId: session.organizationId }, data: { isActive } });
    } else if (kind === "WEBHOOK") {
      await prisma.webhookEndpoint.update({ where: { id, organizationId: session.organizationId }, data: { isActive } });
    } else {
      await prisma.reportingTag.update({ where: { id, organizationId: session.organizationId }, data: { isActive } });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Toggle failed" }, { status: 400 });
  }
}
