import { prisma } from "@/lib/prisma";

export type ArchiveReason =
  | "sync"
  | "order"
  | "manual-count"
  | "manual-edit"
  | "manual-delete"
  | "cleanup-stale";

type ExpirationRow = {
  id: string;
  expirationDate: Date;
  count: number;
  neplytvatConfirmed: boolean;
};

type ProductRef = {
  id: string;
  productName: string;
  code: string | null;
};

function archiveData(product: ProductRef, exp: ExpirationRow, removed: number, reason: ArchiveReason) {
  return {
    expirationId: exp.id,
    stockProductId: product.id,
    productName: product.productName,
    productCode: product.code,
    expirationDate: exp.expirationDate,
    count: removed,
    neplytvatConfirmed: exp.neplytvatConfirmed,
    reason,
  };
}

/** Copy (part of) an expiration batch to the archive before it is reduced or deleted. */
export async function archiveExpiration(
  product: ProductRef,
  exp: ExpirationRow,
  removed: number,
  reason: ArchiveReason
) {
  await prisma.expirationArchive.create({ data: archiveData(product, exp, removed, reason) });
}

/**
 * Pure planning step of FIFO consumption: which batches would be deleted / reduced
 * when `diff` pieces leave stock. `expirations` must be sorted by expirationDate asc.
 */
export function planFifo(expirations: ExpirationRow[], diff: number) {
  const deletes: ExpirationRow[] = [];
  const reduces: { exp: ExpirationRow; newCount: number }[] = [];
  let remaining = diff;
  for (const exp of expirations) {
    if (remaining <= 0) break;
    if (exp.count <= remaining) {
      remaining -= exp.count;
      deletes.push(exp);
    } else {
      reduces.push({ exp, newCount: exp.count - remaining });
      remaining = 0;
    }
  }
  return { deletes, reduces };
}

/**
 * Remove `diff` pieces from the soonest-expiring batches (FIFO).
 * Everything removed is archived first.
 */
export async function consumeFifo(
  product: ProductRef & { expirations: ExpirationRow[] },
  diff: number,
  reason: ArchiveReason
) {
  if (diff <= 0) return;
  const { deletes, reduces } = planFifo(product.expirations, diff);
  if (deletes.length === 0 && reduces.length === 0) return;

  await prisma.$transaction([
    prisma.expirationArchive.createMany({
      data: [
        ...deletes.map((e) => archiveData(product, e, e.count, reason)),
        ...reduces.map(({ exp, newCount }) => archiveData(product, exp, exp.count - newCount, reason)),
      ],
    }),
    ...deletes.map((e) => prisma.expirationDate.delete({ where: { id: e.id } })),
    ...reduces.map(({ exp, newCount }) =>
      prisma.expirationDate.update({ where: { id: exp.id }, data: { count: newCount } })
    ),
  ]);
}

/** Archive and delete all expiration batches of a product. */
export async function archiveAndDeleteAll(
  product: ProductRef & { expirations: ExpirationRow[] },
  reason: ArchiveReason
) {
  if (product.expirations.length === 0) return;
  await prisma.$transaction([
    prisma.expirationArchive.createMany({
      data: product.expirations.map((e) => archiveData(product, e, e.count, reason)),
    }),
    prisma.expirationDate.deleteMany({ where: { stockProductId: product.id } }),
  ]);
}

/** Current expiration dates joined with product info (used by snapshots and export). */
export async function exportExpirations() {
  const rows = await prisma.expirationDate.findMany({
    include: { stockProduct: { select: { productName: true, code: true, totalCount: true } } },
    orderBy: [{ stockProductId: "asc" }, { expirationDate: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    stockProductId: r.stockProductId,
    productName: r.stockProduct.productName,
    productCode: r.stockProduct.code,
    totalCount: r.stockProduct.totalCount,
    expirationDate: r.expirationDate.toISOString(),
    count: r.count,
    neplytvatConfirmed: r.neplytvatConfirmed,
  }));
}

const SNAPSHOT_KEEP = 60;

/** Store a full copy of all expiration dates. Skips if there is nothing to save. */
export async function takeSnapshot(reason: string) {
  const data = await exportExpirations();
  if (data.length === 0) return null;
  const snapshot = await prisma.expirationSnapshot.create({
    data: { reason, rowCount: data.length, data },
    select: { id: true, rowCount: true, createdAt: true },
  });

  // Prune old snapshots, but never delete the newest SNAPSHOT_KEEP
  const old = await prisma.expirationSnapshot.findMany({
    orderBy: { createdAt: "desc" },
    skip: SNAPSHOT_KEEP,
    select: { id: true },
  });
  if (old.length > 0) {
    await prisma.expirationSnapshot.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  }
  return snapshot;
}

/** Take a snapshot unless one was taken within `maxAgeMinutes`. */
export async function ensureRecentSnapshot(reason: string, maxAgeMinutes = 60) {
  const since = new Date(Date.now() - maxAgeMinutes * 60 * 1000);
  const recent = await prisma.expirationSnapshot.findFirst({
    where: { createdAt: { gte: since } },
    select: { id: true },
  });
  if (recent) return null;
  return takeSnapshot(reason);
}
