-- AlterEnum
ALTER TYPE "SiteIssueStatus" ADD VALUE 'VERIFYING';

-- AlterTable
ALTER TABLE "SiteIssue" ADD COLUMN     "revisionTaskId" UUID,
ADD COLUMN     "submittedBy" UUID;

-- CreateTable
CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "admin" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoginSession" (
    "hash" TEXT NOT NULL,
    "accountId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoginSession_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "AccessRole" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" TEXT[],

    CONSTRAINT "AccessRole_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "AccessGrant" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "areaId" UUID,
    "roleCode" TEXT NOT NULL,

    CONSTRAINT "AccessGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalTemplate" (
    "projectId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "steps" JSONB NOT NULL,

    CONSTRAINT "ApprovalTemplate_pkey" PRIMARY KEY ("projectId","kind")
);

-- CreateTable
CREATE TABLE "ApprovalCase" (
    "id" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "ownerId" UUID,
    "revision" INTEGER NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 1,
    "stage" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "steps" JSONB NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalAction" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "actorName" TEXT NOT NULL,
    "stage" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperationLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "actorName" TEXT,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OperationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "StockDocument" (
    "id" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "draftId" UUID,
    "lineKey" TEXT NOT NULL,
    "parentId" UUID,
    "componentId" UUID,
    "kind" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "batchCode" TEXT,
    "materialCode" TEXT NOT NULL,
    "materialName" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "specification" TEXT,
    "qty" DECIMAL(20,6) NOT NULL,
    "note" TEXT,
    "location" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogRevision" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "recordId" UUID NOT NULL,
    "snapshot" JSONB NOT NULL,
    "actorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteActivity" (
    "id" UUID NOT NULL,
    "releaseId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "source" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "issueId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteActivity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_username_key" ON "Account"("username");

-- CreateIndex
CREATE INDEX "LoginSession_accountId_idx" ON "LoginSession"("accountId");

-- CreateIndex
CREATE INDEX "LoginSession_expiresAt_idx" ON "LoginSession"("expiresAt");

-- CreateIndex
CREATE INDEX "AccessGrant_accountId_projectId_areaId_idx" ON "AccessGrant"("accountId", "projectId", "areaId");

-- CreateIndex
CREATE INDEX "ApprovalCase_areaId_kind_status_idx" ON "ApprovalCase"("areaId", "kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalCase_kind_subjectId_round_key" ON "ApprovalCase"("kind", "subjectId", "round");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalAction_caseId_stage_key" ON "ApprovalAction"("caseId", "stage");

-- CreateIndex
CREATE INDEX "OperationLog_createdAt_idx" ON "OperationLog"("createdAt");

-- CreateIndex
CREATE INDEX "StockDocument_areaId_batchCode_idx" ON "StockDocument"("areaId", "batchCode");

-- CreateIndex
CREATE INDEX "StockDocument_parentId_kind_status_idx" ON "StockDocument"("parentId", "kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "StockDocument_areaId_number_key" ON "StockDocument"("areaId", "number");

-- CreateIndex
CREATE INDEX "CatalogRevision_kind_recordId_createdAt_idx" ON "CatalogRevision"("kind", "recordId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SiteActivity_issueId_key" ON "SiteActivity"("issueId");

-- CreateIndex
CREATE INDEX "SiteActivity_releaseId_kind_status_idx" ON "SiteActivity"("releaseId", "kind", "status");

-- AddForeignKey
ALTER TABLE "SiteIssue" ADD CONSTRAINT "SiteIssue_revisionTaskId_fkey" FOREIGN KEY ("revisionTaskId") REFERENCES "DesignTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoginSession" ADD CONSTRAINT "LoginSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessGrant" ADD CONSTRAINT "AccessGrant_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessGrant" ADD CONSTRAINT "AccessGrant_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessGrant" ADD CONSTRAINT "AccessGrant_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessGrant" ADD CONSTRAINT "AccessGrant_roleCode_fkey" FOREIGN KEY ("roleCode") REFERENCES "AccessRole"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalTemplate" ADD CONSTRAINT "ApprovalTemplate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalCase" ADD CONSTRAINT "ApprovalCase_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalCase" ADD CONSTRAINT "ApprovalCase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalAction" ADD CONSTRAINT "ApprovalAction_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ApprovalCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockDocument" ADD CONSTRAINT "StockDocument_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockDocument" ADD CONSTRAINT "StockDocument_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "DeliverableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockDocument" ADD CONSTRAINT "StockDocument_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "ProcurementDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockDocument" ADD CONSTRAINT "StockDocument_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "StockDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockDocument" ADD CONSTRAINT "StockDocument_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "ModelComponent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteActivity" ADD CONSTRAINT "SiteActivity_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "SiteIssue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteActivity" ADD CONSTRAINT "SiteActivity_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "DeliverableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO "ApprovalCase" ("id", "areaId", "kind", "subjectId", "title", "revision", "steps", "updatedAt")
SELECT gen_random_uuid(), "areaId", 'DESIGN', id, title, 0,
  '[{"name":"专业审核","role":"REVIEWER"},{"name":"成果复审","role":"LEAD"}]'::jsonb, CURRENT_TIMESTAMP
FROM "DeliverableVersion" WHERE status = 'IN_REVIEW' AND "taskId" IS NOT NULL;
