CREATE TABLE "DashboardCamera" (
  "id" UUID PRIMARY KEY,
  "areaId" UUID NOT NULL REFERENCES "Area"("id") ON DELETE RESTRICT,
  "channel" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "installation" TEXT NOT NULL,
  "coverage" JSONB NOT NULL,
  "state" TEXT NOT NULL,
  UNIQUE ("areaId","channel")
);

CREATE TABLE "DashboardWorkPackage" (
  "id" UUID PRIMARY KEY,
  "taskId" UUID NOT NULL UNIQUE REFERENCES "ConstructionTask"("id") ON DELETE RESTRICT,
  "workStep" TEXT NOT NULL,
  "unit" TEXT NOT NULL,
  "total" DECIMAL(20,6) NOT NULL CHECK ("total" > 0),
  "plan" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "SiteActivity" ADD COLUMN "workPackageId" UUID REFERENCES "DashboardWorkPackage"("id") ON DELETE RESTRICT,
  ADD COLUMN "workDate" DATE, ADD COLUMN "workQuantity" DECIMAL(20,6), ADD COLUMN "workApprovedAt" TIMESTAMP(3);
CREATE INDEX "SiteActivity_workPackageId_status_workDate_idx" ON "SiteActivity"("workPackageId","status","workDate");
