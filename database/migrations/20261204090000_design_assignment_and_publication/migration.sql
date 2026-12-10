BEGIN;

ALTER TABLE "DesignTask"
  ADD COLUMN "assigneeId" UUID,
  ADD COLUMN "assignedAt" TIMESTAMP(3),
  ADD COLUMN "assignedById" UUID,
  ADD COLUMN scope TEXT,
  ADD COLUMN requirements TEXT,
  ADD COLUMN "deliverableRequirements" TEXT,
  ADD COLUMN "dueDate" DATE,
  ADD COLUMN attachments JSONB,
  ADD COLUMN "baseReleaseId" UUID,
  ADD CONSTRAINT "DesignTask_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "Account"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "DesignTask_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "Account"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "DesignTask_baseReleaseId_areaId_fkey" FOREIGN KEY ("baseReleaseId","areaId") REFERENCES "DeliverableVersion"(id,"areaId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "DesignTask_assigneeId_idx" ON "DesignTask"("assigneeId");

ALTER TABLE "DeliverableVersion"
  ADD COLUMN "submittedAt" TIMESTAMP(3),
  ADD COLUMN "submittedById" UUID,
  ADD COLUMN attachments JSONB,
  ADD CONSTRAINT "DeliverableVersion_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "Account"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
UPDATE "DeliverableVersion" v SET "submittedAt" = c."createdAt", "submittedById" = c."ownerId"
FROM "ApprovalCase" c
WHERE c.kind = 'DESIGN' AND c."subjectId" = v.id AND c.round = 1 AND c."areaId" = v."areaId";

CREATE TABLE "ReleaseRequest" (
  id UUID PRIMARY KEY,
  "serialNo" TEXT,
  "areaId" UUID NOT NULL,
  "submissionId" UUID NOT NULL,
  "priorReleaseId" UUID,
  title TEXT NOT NULL,
  note TEXT,
  attachments JSONB,
  status TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approvedAt" TIMESTAMP(3),
  CONSTRAINT "ReleaseRequest_submissionId_areaId_fkey" FOREIGN KEY ("submissionId","areaId") REFERENCES "DeliverableVersion"(id,"areaId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReleaseRequest_priorReleaseId_areaId_fkey" FOREIGN KEY ("priorReleaseId","areaId") REFERENCES "DeliverableVersion"(id,"areaId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReleaseRequest_status_check" CHECK (status IN ('PENDING','APPROVED','REJECTED','DENIED'))
);
CREATE UNIQUE INDEX "ReleaseRequest_serialNo_key" ON "ReleaseRequest"("serialNo");
CREATE INDEX "ReleaseRequest_submissionId_createdAt_idx" ON "ReleaseRequest"("submissionId","createdAt");
CREATE UNIQUE INDEX "ReleaseRequest_one_pending" ON "ReleaseRequest"("submissionId") WHERE status = 'PENDING';
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "ReleaseRequest"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('area');

COMMIT;

