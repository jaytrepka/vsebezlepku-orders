import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listLowStock } from "@/lib/stockChecks";

export async function GET() {
  try {
    return NextResponse.json({ items: await listLowStock() });
  } catch (error) {
    console.error("Stock checks list error:", error);
    return NextResponse.json({ error: "Failed to load stock checks" }, { status: 500 });
  }
}

// Record a physical check.
// { stockProductId, result: "ok" } – shelf count matches the system
// { stockProductId, result: "mismatch", actualCount } – shelf differs → creates a TODO task to fix Shoptet
export async function POST(request: NextRequest) {
  try {
    const { stockProductId, result, actualCount } = await request.json();
    if (!stockProductId || (result !== "ok" && result !== "mismatch")) {
      return NextResponse.json({ error: "stockProductId a result (ok|mismatch) jsou povinné" }, { status: 400 });
    }

    const product = await prisma.stockProduct.findUnique({
      where: { id: stockProductId },
      include: { stockCheck: true },
    });
    if (!product) return NextResponse.json({ error: "Produkt nenalezen" }, { status: 404 });

    const systemCount = product.totalCount;
    let status: "ok" | "mismatch" = result;
    let shelfCount = systemCount;
    if (result === "mismatch") {
      shelfCount = Number(actualCount);
      if (!Number.isInteger(shelfCount) || shelfCount < 0) {
        return NextResponse.json({ error: "Zadejte skutečný počet kusů (celé číslo ≥ 0)" }, { status: 400 });
      }
      if (shelfCount === systemCount) status = "ok"; // typed the same number → it matches
    }

    let taskId: string | null = null;
    if (status === "mismatch") {
      // Replace an older open task for the same product instead of piling them up
      const oldTaskId = product.stockCheck?.taskId;
      if (oldTaskId) await prisma.task.deleteMany({ where: { id: oldTaskId, done: false } });

      const maxOrder = await prisma.task.aggregate({ _max: { sortOrder: true }, where: { priority: "high" } });
      const task = await prisma.task.create({
        data: {
          title: `Opravit sklad v Shoptetu: ${product.productName}${product.code ? ` (${product.code})` : ""} – systém ${systemCount} ks, reálně ${shelfCount} ks`,
          priority: "high",
          sortOrder: (maxOrder._max.sortOrder ?? -1) + 1,
        },
      });
      taskId = task.id;
    }

    const data = {
      status,
      confirmedCount: systemCount,
      actualCount: shelfCount,
      checkedAt: new Date(),
      taskId,
    };
    const check = await prisma.stockCheck.upsert({
      where: { stockProductId },
      update: data,
      create: { stockProductId, ...data },
    });

    return NextResponse.json({ success: true, check });
  } catch (error) {
    console.error("Stock check save error:", error);
    return NextResponse.json({ error: "Nepodařilo se uložit kontrolu" }, { status: 500 });
  }
}
