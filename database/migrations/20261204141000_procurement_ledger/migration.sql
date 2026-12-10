BEGIN;
ALTER TABLE "StockDocument"
  ALTER COLUMN "releaseId" DROP NOT NULL,
  ADD COLUMN "arrivalOutcome" TEXT,
  ADD COLUMN "evidence" JSONB,
  ADD COLUMN "sourceName" TEXT,
  ADD COLUMN "stockReason" TEXT,
  ADD COLUMN "bookQty" DECIMAL(20,6),
  ADD COLUMN "destinationAreaId" UUID,
  ADD CONSTRAINT "StockDocument_destinationAreaId_fkey" FOREIGN KEY ("destinationAreaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "StockDocument_arrival_outcome" CHECK ("arrivalOutcome" IS NULL OR ("kind" = 'RECEIPT' AND "arrivalOutcome" IN ('ACCEPTED','REJECTED'))),
  ADD CONSTRAINT "StockDocument_count_qty" CHECK ("kind" <> 'COUNT' OR ("bookQty" IS NOT NULL AND "bookQty" >= 0 AND "qty" >= 0)),
  ADD CONSTRAINT "StockDocument_transfer_area" CHECK ("kind" <> 'TRANSFER' OR ("destinationAreaId" IS NOT NULL AND "destinationAreaId" <> "areaId")),
  ADD CONSTRAINT "StockDocument_transfer_receipt_parent" CHECK ("kind" <> 'TRANSFER_RECEIPT' OR "parentId" IS NOT NULL);
CREATE INDEX "StockDocument_destinationAreaId_idx" ON "StockDocument"("destinationAreaId");
CREATE UNIQUE INDEX "StockDocument_transfer_receipt_once" ON "StockDocument"("parentId") WHERE "kind" = 'TRANSFER_RECEIPT';
COMMIT;
