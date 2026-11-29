import { NextRequest, NextResponse } from "next/server";
import { takeSnapshot } from "@/lib/expirations";

// GET - Take a full snapshot of all expiration dates (called daily by Vercel Cron, see vercel.json)
// When CRON_SECRET is set, Vercel sends it as "Authorization: Bearer <secret>".
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const snapshot = await takeSnapshot("daily");
    return NextResponse.json({ snapshot });
  } catch (error) {
    console.error("Expiration snapshot error:", error);
    return NextResponse.json({ error: "Failed to take snapshot" }, { status: 500 });
  }
}
