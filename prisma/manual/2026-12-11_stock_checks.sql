-- Stock checks ("Kontrola skladu"). Apply by hand – never `prisma db push` (would drop AllegroToken).
-- Only CREATEs new objects; touches no existing table.

CREATE TABLE IF NOT EXISTS "StockCheck" (
    "id" TEXT NOT NULL,
    "stockProductId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "confirmedCount" INTEGER NOT NULL,
    "actualCount" INTEGER NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "taskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StockCheck_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockCheck_stockProductId_fkey" FOREIGN KEY ("stockProductId") REFERENCES "StockProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "StockCheck_stockProductId_key" ON "StockCheck"("stockProductId");
