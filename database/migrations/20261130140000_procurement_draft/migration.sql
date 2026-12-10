CREATE TABLE "ProcurementDraft" (
    "id" UUID NOT NULL,
    "deliverableVersionId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "note" TEXT,
    "lines" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProcurementDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProcurementDraft_deliverableVersionId_key" ON "ProcurementDraft"("deliverableVersionId");

ALTER TABLE "ProcurementDraft" ADD CONSTRAINT "ProcurementDraft_deliverableVersionId_fkey" FOREIGN KEY ("deliverableVersionId") REFERENCES "DeliverableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
