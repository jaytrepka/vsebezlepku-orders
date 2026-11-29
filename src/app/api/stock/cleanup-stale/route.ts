import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { archiveAndDeleteAll, takeSnapshot } from "@/lib/expirations";

// Safety guard: refuse (409) when cleanup would zero more than this many products,
// or remove any expiration dates, unless the client resends with force: true.
const MAX_STALE_WITHOUT_CONFIRM = 5;

// POST - Zero out stock products not seen during sync
// Body: { syncedProductNames: string[], force?: boolean }
export async function POST(request: NextRequest) {
  try {
    const { syncedProductNames, force } = await request.json();

    if (!syncedProductNames || !Array.isArray(syncedProductNames)) {
      return NextResponse.json({ error: "syncedProductNames array required" }, { status: 400 });
    }
    if (syncedProductNames.length === 0) {
      // An empty list would zero out every product — never a legitimate sync result.
      return NextResponse.json({ error: "syncedProductNames is empty, refusing to zero all products" }, { status: 400 });
    }

    // Find all stock products NOT in the synced list
    const staleProducts = await prisma.stockProduct.findMany({
      where: {
        productName: { notIn: syncedProductNames },
        totalCount: { gt: 0 },
      },
      include: { expirations: true },
    });

    const withDates = staleProducts.filter((p) => p.expirations.length > 0);
    if (force !== true && (staleProducts.length > MAX_STALE_WITHOUT_CONFIRM || withDates.length > 0)) {
      return NextResponse.json(
        {
          error: "suspicious_cleanup",
          message:
            `Čištění by vynulovalo ${staleProducts.length} produktů, které nebyly na Shoptetu nalezeny` +
            (withDates.length > 0 ? ` (z toho ${withDates.length} s daty trvanlivosti)` : "") +
            `. Nic nebylo změněno.`,
          staleProducts: staleProducts.map((p) => ({
            productName: p.productName,
            totalCount: p.totalCount,
            datedPieces: p.expirations.reduce((s, e) => s + e.count, 0),
          })),
        },
        { status: 409 }
      );
    }

    if (withDates.length > 0) {
      await takeSnapshot("before-cleanup-stale");
    }

    let zeroed = 0;

    for (const product of staleProducts) {
      // Archive + delete all expirations
      await archiveAndDeleteAll(product, "cleanup-stale");

      // Set totalCount to 0
      await prisma.stockProduct.update({
        where: { id: product.id },
        data: { totalCount: 0 },
      });

      zeroed++;
    }

    return NextResponse.json({ zeroed, staleProducts: staleProducts.map(p => p.productName) });
  } catch (error) {
    console.error("Stock cleanup-stale error:", error);
    return NextResponse.json({ error: "Failed to cleanup" }, { status: 500 });
  }
}
