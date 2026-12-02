import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Distinct months (YYYY-MM) that have Allegro orders, newest first
export async function GET() {
  try {
    const orders = await prisma.allegroOrder.findMany({
      select: { boughtAt: true },
      orderBy: { boughtAt: "desc" },
    });
    const monthSet = new Set<string>();
    for (const o of orders) {
      const d = new Date(o.boughtAt);
      monthSet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    return NextResponse.json([...monthSet].sort().reverse());
  } catch (error) {
    console.error("Allegro months fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch months" }, { status: 500 });
  }
}
