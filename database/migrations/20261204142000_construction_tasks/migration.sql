CREATE TABLE "ConstructionTask" (
  "id" UUID NOT NULL,
  "serialNo" TEXT,
  "releaseId" UUID NOT NULL REFERENCES "DeliverableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "assigneeId" UUID NOT NULL,
  "assignee" TEXT NOT NULL,
  "creatorId" UUID NOT NULL,
  "creator" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "requirements" TEXT NOT NULL,
  "dueDate" DATE,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConstructionTask_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ConstructionTask_serialNo_key" ON "ConstructionTask"("serialNo");
CREATE INDEX "ConstructionTask_releaseId_status_idx" ON "ConstructionTask"("releaseId","status");
CREATE TRIGGER "ConstructionTask_assign_serial" BEFORE INSERT ON "ConstructionTask" FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('releaseId');
