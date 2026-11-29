import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { consumeFifo, ensureRecentSnapshot, planFifo } from "@/lib/expirations";

// GET - List all stock products with expirations, sorted by earliest expiration
export async function GET() {
  try {
    const products = await prisma.stockProduct.findMany({
      include: {
        expirations: {
          orderBy: { expirationDate: "asc" },
        },
      },
    });

    // Sort products by their earliest expiration date (products without expirations go last)
    products.sort((a, b) => {
      const aEarliest = a.expirations[0]?.expirationDate;
      const bEarliest = b.expirations[0]?.expirationDate;
      if (!aEarliest && !bEarliest) return a.productName.localeCompare(b.productName);
      if (!aEarliest) return 1;
      if (!bEarliest) return -1;
      return aEarliest.getTime() - bEarliest.getTime();
    });

    return NextResponse.json(products);
  } catch (error) {
    console.error("Stock fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch stock" }, { status: 500 });
  }
}

// POST - Upsert product(s) (used by Tampermonkey script)
// Supports single: { productName: string, totalCount: number }
// Supports batch: { items: [{ name: string, stock: string, code: string }, ...], force?: boolean }
// If count decreased, subtract from soonest-expiring batches first (FIFO); removed dates are archived.
//
// Safety guard (batch mode): if one batch would wipe ALL expiration dates of
// SUSPICIOUS_WIPE_THRESHOLD or more products, nothing is written and 409 is returned
// with the list of affected products. The client must resend with force: true.
const SUSPICIOUS_WIPE_THRESHOLD = 3;

export async function POST(request: NextRequest) {
  try {
    const data = await request.json();

    // Batch mode (from Tampermonkey)
    if (data.items && Array.isArray(data.items)) {
      const items: { productName: string; totalCount: number; code: string | null; key: string }[] = [];
      for (const item of data.items) {
        const productName = item.name;
        const totalCount = parseInt(item.stock, 10);
        if (!productName || isNaN(totalCount) || totalCount < 0) continue;
        items.push({ productName, totalCount, code: item.code || null, key: item.code });
      }

      // Pre-check: which products would lose all their expiration dates?
      const existingProducts = await prisma.stockProduct.findMany({
        where: { productName: { in: items.map((i) => i.productName) } },
        include: { expirations: { orderBy: { expirationDate: "asc" } } },
      });
      const byName = new Map(existingProducts.map((p) => [p.productName, p]));
      const wipes = items
        .map((item) => {
          const existing = byName.get(item.productName);
          if (!existing || existing.expirations.length === 0) return null;
          const { deletes } = planFifo(existing.expirations, existing.totalCount - item.totalCount);
          if (deletes.length < existing.expirations.length) return null;
          return {
            productName: item.productName,
            from: existing.totalCount,
            to: item.totalCount,
            datedPieces: existing.expirations.reduce((s, e) => s + e.count, 0),
          };
        })
        .filter((w) => w !== null);

      if (wipes.length >= SUSPICIOUS_WIPE_THRESHOLD && data.force !== true) {
        return NextResponse.json(
          {
            error: "suspicious_wipe",
            message: `Tato dávka by smazala všechna data trvanlivosti u ${wipes.length} produktů. Nic nebylo uloženo.`,
            wipes,
          },
          { status: 409 }
        );
      }

      // Safety net: full copy of all dates before a sync starts changing them
      await ensureRecentSnapshot("before-sync", 60);

      const results: Record<string, {
        found: boolean;
        totalCount: number;
        earliest: { date: string; count: number } | null;
        expirations: { date: string; count: number; neplytvatConfirmed: boolean }[];
      }> = {};

      for (const item of items) {
        const product = await upsertProduct(item.productName, item.totalCount, item.code, byName.get(item.productName));
        const expirations = product.expirations || [];

        results[item.key] = {
          found: expirations.length > 0,
          totalCount: product.totalCount,
          earliest: expirations.length > 0
            ? { date: expirations[0].expirationDate.toISOString(), count: expirations[0].count }
            : null,
          expirations: expirations.map((e) => ({
            date: e.expirationDate.toISOString(),
            count: e.count,
            neplytvatConfirmed: e.neplytvatConfirmed,
          })),
        };
      }

      return NextResponse.json(results);
    }

    // Single mode
    const { productName, totalCount } = data;
    if (!productName || totalCount === undefined) {
      return NextResponse.json({ error: "productName and totalCount required" }, { status: 400 });
    }

    const product = await upsertProduct(productName, totalCount, data.code || null);
    return NextResponse.json(product);
  } catch (error) {
    console.error("Stock upsert error:", error);
    return NextResponse.json({ error: "Failed to upsert stock" }, { status: 500 });
  }
}

type ProductWithExpirations = Prisma.StockProductGetPayload<{ include: { expirations: true } }>;

async function upsertProduct(
  productName: string,
  totalCount: number,
  code: string | null = null,
  prefetched?: ProductWithExpirations
) {
  const existing = prefetched ?? await prisma.stockProduct.findUnique({
    where: { productName },
    include: { expirations: { orderBy: { expirationDate: "asc" } } },
  });

  if (!existing) {
    return await prisma.stockProduct.create({
      data: { productName, totalCount, code },
      include: { expirations: true },
    });
  }

  // Count decreased — subtract from soonest-expiring batches (FIFO), archiving what is removed
  await consumeFifo(existing, existing.totalCount - totalCount, "sync");

  const updateData: { totalCount: number; code?: string } = { totalCount };
  if (code) updateData.code = code;

  return await prisma.stockProduct.update({
    where: { productName },
    data: updateData,
    include: { expirations: { orderBy: { expirationDate: "asc" } } },
  });
}

// PATCH - Manually update totalCount for a stock product
export async function PATCH(request: NextRequest) {
  try {
    const { id, totalCount } = await request.json();
    if (!id || totalCount === undefined || totalCount < 0) {
      return NextResponse.json({ error: "id and totalCount (>= 0) required" }, { status: 400 });
    }

    const existing = await prisma.stockProduct.findUnique({
      where: { id },
      include: { expirations: { orderBy: { expirationDate: "asc" } } },
    });
    if (!existing) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }

    await consumeFifo(existing, existing.totalCount - totalCount, "manual-count");

    const product = await prisma.stockProduct.update({
      where: { id },
      data: { totalCount },
      include: { expirations: { orderBy: { expirationDate: "asc" } } },
    });

    return NextResponse.json(product);
  } catch (error) {
    console.error("Stock patch error:", error);
    return NextResponse.json({ error: "Failed to update stock" }, { status: 500 });
  }
}
