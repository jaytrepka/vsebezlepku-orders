import { NextResponse } from "next/server";
import { countUncheckedLowStock } from "@/lib/stockChecks";

// Badge count: low-stock products (1–5 pcs) not physically confirmed
export async function GET() {
  try {
    return NextResponse.json({ count: await countUncheckedLowStock() });
  } catch (error) {
    console.error("Stock checks count error:", error);
    return NextResponse.json({ count: 0 });
  }
}
