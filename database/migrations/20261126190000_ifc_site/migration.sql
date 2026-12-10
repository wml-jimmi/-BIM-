-- CreateEnum
CREATE TYPE "SiteIssueSource" AS ENUM ('PC', 'MOBILE', 'CLASH_DEMO');

-- CreateEnum
CREATE TYPE "SiteIssueStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED');

-- AlterTable
ALTER TABLE "ModelVersion" ADD COLUMN     "ifcPreviewKey" TEXT;

-- AlterTable
ALTER TABLE "ModelComponent" ADD COLUMN     "ifcGlobalId" TEXT,
ADD COLUMN     "ifcType" TEXT;

-- CreateTable
CREATE TABLE "SiteIssue" (
    "id" UUID NOT NULL,
    "deliverableVersionId" UUID NOT NULL,
    "componentId" UUID,
    "source" "SiteIssueSource" NOT NULL,
    "status" "SiteIssueStatus" NOT NULL DEFAULT 'OPEN',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "sender" TEXT,
    "resolution" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteProgress" (
    "deliverableVersionId" UUID NOT NULL,
    "percent" INTEGER NOT NULL,
    "note" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteProgress_pkey" PRIMARY KEY ("deliverableVersionId")
);

-- CreateIndex
CREATE INDEX "SiteIssue_deliverableVersionId_createdAt_idx" ON "SiteIssue"("deliverableVersionId", "createdAt");

-- AddForeignKey
ALTER TABLE "SiteIssue" ADD CONSTRAINT "SiteIssue_deliverableVersionId_fkey" FOREIGN KEY ("deliverableVersionId") REFERENCES "DeliverableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteIssue" ADD CONSTRAINT "SiteIssue_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "ModelComponent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteProgress" ADD CONSTRAINT "SiteProgress_deliverableVersionId_fkey" FOREIGN KEY ("deliverableVersionId") REFERENCES "DeliverableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

