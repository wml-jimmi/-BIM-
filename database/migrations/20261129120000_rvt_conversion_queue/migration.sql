-- AlterTable
ALTER TABLE "RvtImport" ADD COLUMN     "conversionNextAt" TIMESTAMP(3),
ADD COLUMN     "conversionProvider" TEXT,
ADD COLUMN     "conversionStartedAt" TIMESTAMP(3),
ADD COLUMN     "leaseToken" UUID,
ADD COLUMN     "leaseUntil" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "RvtImport_status_conversionNextAt_idx" ON "RvtImport"("status", "conversionNextAt");

