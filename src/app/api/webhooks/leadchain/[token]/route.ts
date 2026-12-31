import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { ingestLeadChainWebhook } from "@/lib/suites/marketing-suite-service";

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const rawBody = await req.text();
    const signatureHeader =
      req.headers.get("x-leadchain-signature") ??
      req.headers.get("x-hub-signature-256");

    const result = await ingestLeadChainWebhook({
      token,
      rawBody,
      signatureHeader,
    });

    return NextResponse.json(
      {
        accepted: true,
        deduplicated: result.deduplicated,
        platform: result.platform,
        lead: {
          id: result.lead.id,
          leadNumber: result.lead.leadNumber,
          name: result.lead.name,
          status: result.lead.status,
          score: result.lead.score,
        },
      },
      { status: result.deduplicated ? 200 : 201 }
    );
  } catch (error) {
    return handleApiError(error, "LeadChain webhook rejected", 400);
  }
}
