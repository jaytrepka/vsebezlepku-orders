-- Allegro orders (label printing only). Apply by hand – never `prisma db push` (would drop AllegroToken).
-- Only CREATEs new objects; touches no existing table.

CREATE TABLE IF NOT EXISTS "AllegroOrder" (
    "id" TEXT NOT NULL,
    "checkoutFormId" TEXT NOT NULL,
    "marketplace" TEXT,
    "status" TEXT NOT NULL,
    "fulfillmentStatus" TEXT,
    "buyerLogin" TEXT,
    "buyerName" TEXT,
    "boughtAt" TIMESTAMP(3) NOT NULL,
    "allegroUpdatedAt" TIMESTAMP(3),
    "totalPrice" TEXT,
    "currency" TEXT,
    "deliveryMethod" TEXT,
    "rawJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AllegroOrder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AllegroOrder_checkoutFormId_key" ON "AllegroOrder"("checkoutFormId");
CREATE INDEX IF NOT EXISTS "AllegroOrder_boughtAt_idx" ON "AllegroOrder"("boughtAt");

CREATE TABLE IF NOT EXISTS "AllegroOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "lineItemId" TEXT NOT NULL,
    "offerId" TEXT,
    "offerName" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "productCode" TEXT,
    "productUrl" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" TEXT,
    "labelId" TEXT,
    CONSTRAINT "AllegroOrderItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AllegroOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "AllegroOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AllegroOrderItem_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "ProductLabel"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "AllegroOrderItem_lineItemId_key" ON "AllegroOrderItem"("lineItemId");
CREATE INDEX IF NOT EXISTS "AllegroOrderItem_orderId_idx" ON "AllegroOrderItem"("orderId");
