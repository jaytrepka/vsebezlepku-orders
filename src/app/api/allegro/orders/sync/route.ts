import { NextRequest, NextResponse } from "next/server";
import { syncAllegroOrders } from "@/lib/allegroOrders";

export const maxDuration = 60;

// Who may trigger a sync:
//  - Gmail Apps Script (on "You have sold…" e-mail): header x-webhook-secret = WEBHOOK_SECRET
//  - Vercel cron: Authorization: Bearer CRON_SECRET (when CRON_SECRET is set)
//  - the "Synchronizovat" button in the app (same-origin browser request)
function isAuthorized(request: NextRequest): boolean {
  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (webhookSecret && request.headers.get("x-webhook-secret") === webhookSecret) return true;

  const cronSecret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (cronSecret ? auth === `Bearer ${cronSecret}` : request.headers.get("user-agent")?.startsWith("vercel-cron")) {
    return true;
  }

  return request.headers.get("sec-fetch-site") === "same-origin";
}

async function handle(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Neautorizováno" }, { status: 401 });
  }
  const sinceDaysParam = new URL(request.url).searchParams.get("sinceDays");
  const sinceDays = sinceDaysParam ? Math.min(60, Math.max(1, Number(sinceDaysParam) || 0)) : undefined;

  const result = await syncAllegroOrders({ sinceDays });
  return NextResponse.json(result, { status: result.success ? 200 : 500 });
}

export const GET = handle;
export const POST = handle;
