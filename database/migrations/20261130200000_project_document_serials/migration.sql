BEGIN;
CREATE TABLE "ProjectDocumentSequence" (
  "projectId" UUID PRIMARY KEY REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "value" BIGINT NOT NULL
);

CREATE FUNCTION curtain_next_document_number(project_id UUID) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
  next_value BIGINT;
  project_code TEXT;
BEGIN
  SELECT code INTO STRICT project_code FROM "Project" WHERE id = project_id;
  INSERT INTO "ProjectDocumentSequence" ("projectId", value) VALUES (project_id, 1)
  ON CONFLICT ("projectId") DO UPDATE SET value = "ProjectDocumentSequence".value + 1
  RETURNING value INTO next_value;
  RETURN project_code || '-' || lpad(next_value::text, greatest(6, length(next_value::text)), '0');
END;
$$;

CREATE FUNCTION curtain_assign_document_number() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  area_id UUID;
  project_id UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."serialNo" IS NOT NULL THEN
    IF NEW."serialNo" IS DISTINCT FROM OLD."serialNo" THEN
      RAISE EXCEPTION 'Document serial cannot be changed';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_ARGV[0] = 'area' THEN
    area_id := (to_jsonb(NEW)->>'areaId')::uuid;
  ELSE
    SELECT "areaId" INTO STRICT area_id FROM "DeliverableVersion" WHERE id = (to_jsonb(NEW)->>TG_ARGV[0])::uuid;
  END IF;
  SELECT "projectId" INTO STRICT project_id FROM "Area" WHERE id = area_id;
  NEW."serialNo" := curtain_next_document_number(project_id);
  IF TG_TABLE_NAME = 'StockDocument' THEN
    IF NEW.number = '' THEN
      NEW.number := NEW."serialNo";
    END IF;
  ELSIF TG_TABLE_NAME = 'DesignTask' THEN
    IF NEW.code = '' THEN
      NEW.code := NEW."serialNo";
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE "ModelVersion" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "ModelVersion"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('area');
UPDATE "ModelVersion" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "ModelVersion_serialNo_key" ON "ModelVersion"("serialNo");

ALTER TABLE "RvtImport" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "RvtImport"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('area');
UPDATE "RvtImport" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "RvtImport_serialNo_key" ON "RvtImport"("serialNo");

ALTER TABLE "DesignTask" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "DesignTask"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('area');
UPDATE "DesignTask" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "DesignTask_serialNo_key" ON "DesignTask"("serialNo");

ALTER TABLE "DeliverableVersion" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "DeliverableVersion"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('area');
UPDATE "DeliverableVersion" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "DeliverableVersion_serialNo_key" ON "DeliverableVersion"("serialNo");

ALTER TABLE "ProcurementDraft" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "ProcurementDraft"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('deliverableVersionId');
UPDATE "ProcurementDraft" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "ProcurementDraft_serialNo_key" ON "ProcurementDraft"("serialNo");

ALTER TABLE "SiteIssue" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "SiteIssue"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('deliverableVersionId');
UPDATE "SiteIssue" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "SiteIssue_serialNo_key" ON "SiteIssue"("serialNo");

ALTER TABLE "SiteActivity" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "SiteActivity"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('releaseId');
UPDATE "SiteActivity" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "SiteActivity_serialNo_key" ON "SiteActivity"("serialNo");

ALTER TABLE "SiteProgressEvent" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "SiteProgressEvent"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('deliverableVersionId');
UPDATE "SiteProgressEvent" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "SiteProgressEvent_serialNo_key" ON "SiteProgressEvent"("serialNo");

ALTER TABLE "StockDocument" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "StockDocument"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('area');
UPDATE "StockDocument" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "StockDocument_serialNo_key" ON "StockDocument"("serialNo");

ALTER TABLE "ApprovalCase" ADD COLUMN "serialNo" TEXT;
CREATE TRIGGER document_serial BEFORE INSERT OR UPDATE OF "serialNo" ON "ApprovalCase"
  FOR EACH ROW EXECUTE FUNCTION curtain_assign_document_number('area');
UPDATE "ApprovalCase" SET "serialNo" = NULL;
CREATE UNIQUE INDEX "ApprovalCase_serialNo_key" ON "ApprovalCase"("serialNo");
COMMIT;
