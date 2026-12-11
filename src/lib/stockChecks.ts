import { prisma } from "@/lib/prisma";

// "Kontrola skladu": products with 1–5 pcs must be physically checked.
//  - A check stores the system count it confirmed.
//  - Sales don't invalidate it (shelf and system both go down).
//  - It needs a re-check when the system count rises above the confirmed count
//    (restock / manual change in Shoptet) or after CHECK_VALID_DAYS.
//  - A mismatch stays red until the system count equals the count found on the shelf
//    (i.e. it was fixed in Shoptet and synced), then it turns into a normal "ok" check.

export const LOW_STOCK_MAX = 5;
export const CHECK_VALID_DAYS = 30;

export type StockCheckState = "unchecked" | "ok" | "recheck_increase" | "recheck_expired" | "mismatch";

export interface LowStockItem {
  id: string;
  productName: string;
  code: string | null;
  totalCount: number;
  state: StockCheckState;
  check: {
    status: string;
    confirmedCount: number;
    actualCount: number;
    checkedAt: Date;
    taskId: string | null;
  } | null;
  locations: { shelfName: string; floor: number; column: number; row: number; pieces: number }[];
}

type CheckRow = { id: string; status: string; confirmedCount: number; actualCount: number; checkedAt: Date };

export function evaluateCheck(totalCount: number, check: CheckRow | null, now = Date.now()): StockCheckState {
  if (!check) return "unchecked";
  if (check.status === "mismatch") return "mismatch";
  if (totalCount > check.confirmedCount) return "recheck_increase";
  if (now - check.checkedAt.getTime() > CHECK_VALID_DAYS * 24 * 60 * 60 * 1000) return "recheck_expired";
  return "ok";
}

async function loadLowStockProducts() {
  const products = await prisma.stockProduct.findMany({
    where: { totalCount: { gte: 1, lte: LOW_STOCK_MAX } },
    include: { stockCheck: true },
    orderBy: [{ totalCount: "asc" }, { productName: "asc" }],
  });

  // Auto-resolve mismatches that were fixed in Shoptet (system count now equals shelf count).
  for (const p of products) {
    const c = p.stockCheck;
    if (c && c.status === "mismatch" && p.totalCount === c.actualCount) {
      p.stockCheck = await prisma.stockCheck.update({
        where: { id: c.id },
        data: { status: "ok", confirmedCount: p.totalCount },
      });
    }
  }
  return products;
}

export async function countUncheckedLowStock(): Promise<number> {
  const products = await loadLowStockProducts();
  const now = Date.now();
  return products.filter((p) => evaluateCheck(p.totalCount, p.stockCheck, now) !== "ok").length;
}

export async function listLowStock(): Promise<LowStockItem[]> {
  const products = await loadLowStockProducts();
  const now = Date.now();

  const boxes = await prisma.shelfBox.findMany({
    where: { productName: { in: products.map((p) => p.productName) }, pieces: { gt: 0 } },
    include: { shelf: { select: { name: true } } },
  });

  return products.map((p) => ({
    id: p.id,
    productName: p.productName,
    code: p.code,
    totalCount: p.totalCount,
    state: evaluateCheck(p.totalCount, p.stockCheck, now),
    check: p.stockCheck
      ? {
          status: p.stockCheck.status,
          confirmedCount: p.stockCheck.confirmedCount,
          actualCount: p.stockCheck.actualCount,
          checkedAt: p.stockCheck.checkedAt,
          taskId: p.stockCheck.taskId,
        }
      : null,
    locations: boxes
      .filter((b) => b.productName === p.productName)
      .map((b) => ({
        shelfName: b.shelf.name,
        floor: b.floor + 1,
        column: b.column + 1,
        row: b.row + 1,
        pieces: b.pieces,
      })),
  }));
}
