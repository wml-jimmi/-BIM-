ALTER TABLE "RvtImport"
  ADD COLUMN "failureStage" TEXT,
  ADD COLUMN "ifcSizeBytes" DOUBLE PRECISION,
  ADD COLUMN "ifcSizeIsExact" BOOLEAN;
