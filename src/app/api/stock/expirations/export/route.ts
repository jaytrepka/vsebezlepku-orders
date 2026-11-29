import { NextResponse } from "next/server";
import { exportExpirations } from "@/lib/expirations";

// GET - Download all current expiration dates as a JSON backup file
export async function GET() {
  try {
    const rows = await exportExpirations();
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(JSON.stringify({ exportedAt: new Date().toISOString(), rows }, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="trvanlivosti-${date}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Expiration export error:", error);
    return NextResponse.json({ error: "Failed to export" }, { status: 500 });
  }
}
