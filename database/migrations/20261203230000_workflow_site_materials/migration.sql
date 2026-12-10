ALTER TYPE "DeliverableStatus" ADD VALUE 'DENIED';
ALTER TYPE "DesignReviewAction" ADD VALUE 'DENIED';

ALTER TABLE "ApprovalTemplate" ADD COLUMN "settings" JSONB;
ALTER TABLE "ApprovalCase" ADD COLUMN "settings" JSONB,
  ADD COLUMN "cursor" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "assigneeId" UUID;
ALTER TABLE "ApprovalAction" ADD COLUMN "turn" INTEGER, ADD COLUMN "targetId" UUID,
  ADD COLUMN "targetName" TEXT, ADD COLUMN "targetStage" INTEGER;
DROP INDEX "ApprovalAction_caseId_stage_key";
CREATE UNIQUE INDEX "ApprovalAction_caseId_turn_key" ON "ApprovalAction"("caseId", "turn");

CREATE TABLE "ApprovalCopy" (
  "caseId" UUID NOT NULL,
  "accountId" UUID NOT NULL,
  "stepKey" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "fields" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApprovalCopy_pkey" PRIMARY KEY ("caseId", "accountId", "stepKey"),
  CONSTRAINT "ApprovalCopy_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ApprovalCase"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ApprovalCopy_accountId_idx" ON "ApprovalCopy"("accountId");

ALTER TABLE "SiteIssue" ADD COLUMN "evidence" JSONB;
ALTER TABLE "SiteActivity" ADD COLUMN "evidence" JSONB;
ALTER TABLE "Material" ADD COLUMN "usage" TEXT NOT NULL DEFAULT 'UNCLASSIFIED';
ALTER TABLE "StockDocument" ADD COLUMN "lossQty" DECIMAL(20,6),
  ADD COLUMN "procurementReason" TEXT,
  ADD CONSTRAINT "StockDocument_valid_loss" CHECK ("lossQty" IS NULL OR ("kind" = 'CONSUME' AND "lossQty" >= 0 AND "lossQty" <= "qty"));
