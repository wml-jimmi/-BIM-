CREATE TABLE "SiteProgressEvent" (
    "id" UUID NOT NULL,
    "deliverableVersionId" UUID NOT NULL,
    "percent" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SiteProgressEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SiteProgressEvent_deliverableVersionId_createdAt_idx" ON "SiteProgressEvent"("deliverableVersionId", "createdAt");
ALTER TABLE "SiteProgressEvent" ADD CONSTRAINT "SiteProgressEvent_deliverableVersionId_fkey" FOREIGN KEY ("deliverableVersionId") REFERENCES "DeliverableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
INSERT INTO "SiteProgressEvent" ("id", "deliverableVersionId", "percent", "note", "createdAt")
SELECT "deliverableVersionId", "deliverableVersionId", "percent", "note", "updatedAt" FROM "SiteProgress";
