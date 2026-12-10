-- CreateEnum
CREATE TYPE "DesignReviewAction" AS ENUM ('SUBMITTED', 'REJECTED', 'APPROVED', 'PUBLISHED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DeliverableStatus" ADD VALUE 'IN_REVIEW';
ALTER TYPE "DeliverableStatus" ADD VALUE 'APPROVED';
ALTER TYPE "DeliverableStatus" ADD VALUE 'SUPERSEDED';

-- AlterTable
ALTER TABLE "ModelVersion" ADD COLUMN     "sourceKey" TEXT,
ADD COLUMN     "sourceName" TEXT;

-- AlterTable
ALTER TABLE "ModelComponent" ADD COLUMN     "componentTypeId" UUID,
ADD COLUMN     "previewColumn" INTEGER,
ADD COLUMN     "previewRow" INTEGER;

-- AlterTable
ALTER TABLE "DeliverableVersion" ADD COLUMN     "drawingKey" TEXT,
ADD COLUMN     "drawingName" TEXT,
ADD COLUMN     "taskId" UUID;

-- CreateTable
CREATE TABLE "DesignTask" (
    "id" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "assignee" TEXT,

    CONSTRAINT "DesignTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesignReviewEvent" (
    "id" UUID NOT NULL,
    "deliverableVersionId" UUID NOT NULL,
    "action" "DesignReviewAction" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DesignReviewEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DesignTask_areaId_code_key" ON "DesignTask"("areaId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "DesignTask_id_areaId_key" ON "DesignTask"("id", "areaId");

-- CreateIndex
CREATE INDEX "DesignReviewEvent_deliverableVersionId_createdAt_idx" ON "DesignReviewEvent"("deliverableVersionId", "createdAt");

-- AddForeignKey
ALTER TABLE "ModelComponent" ADD CONSTRAINT "ModelComponent_componentTypeId_fkey" FOREIGN KEY ("componentTypeId") REFERENCES "ComponentType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverableVersion" ADD CONSTRAINT "DeliverableVersion_taskId_areaId_fkey" FOREIGN KEY ("taskId", "areaId") REFERENCES "DesignTask"("id", "areaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesignTask" ADD CONSTRAINT "DesignTask_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesignReviewEvent" ADD CONSTRAINT "DesignReviewEvent_deliverableVersionId_fkey" FOREIGN KEY ("deliverableVersionId") REFERENCES "DeliverableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

