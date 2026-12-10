ALTER TABLE "ConstructionTask" ADD COLUMN "completedAt" TIMESTAMP(3);

CREATE TABLE "ConstructionTaskComponent" (
  "taskId" UUID NOT NULL REFERENCES "ConstructionTask"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "componentId" UUID NOT NULL REFERENCES "ModelComponent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ConstructionTaskComponent_pkey" PRIMARY KEY ("taskId", "componentId")
);

CREATE INDEX "ConstructionTaskComponent_componentId_idx" ON "ConstructionTaskComponent"("componentId");
