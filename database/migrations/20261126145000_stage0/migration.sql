-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "DeliverableStatus" AS ENUM ('DRAFT', 'REJECTED', 'PUBLISHED');

-- CreateTable
CREATE TABLE "Project" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Area" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Area_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelVersion" (
    "id" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "modelCode" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "ModelVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelComponent" (
    "id" UUID NOT NULL,
    "modelVersionId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "ModelComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliverableVersion" (
    "id" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "status" "DeliverableStatus" NOT NULL,

    CONSTRAINT "DeliverableVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliverableModel" (
    "deliverableVersionId" UUID NOT NULL,
    "modelVersionId" UUID NOT NULL,
    "areaId" UUID NOT NULL,

    CONSTRAINT "DeliverableModel_pkey" PRIMARY KEY ("deliverableVersionId","modelVersionId")
);

-- CreateTable
CREATE TABLE "Material" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,

    CONSTRAINT "Material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialBatch" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "received" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "MaterialBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Project_code_key" ON "Project"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Area_projectId_code_key" ON "Area"("projectId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ModelVersion_areaId_modelCode_version_key" ON "ModelVersion"("areaId", "modelCode", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ModelVersion_id_areaId_key" ON "ModelVersion"("id", "areaId");

-- CreateIndex
CREATE UNIQUE INDEX "ModelComponent_modelVersionId_code_key" ON "ModelComponent"("modelVersionId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "DeliverableVersion_areaId_code_version_key" ON "DeliverableVersion"("areaId", "code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "DeliverableVersion_id_areaId_key" ON "DeliverableVersion"("id", "areaId");

-- CreateIndex
CREATE INDEX "DeliverableModel_modelVersionId_areaId_idx" ON "DeliverableModel"("modelVersionId", "areaId");

-- CreateIndex
CREATE UNIQUE INDEX "Material_code_key" ON "Material"("code");

-- CreateIndex
CREATE UNIQUE INDEX "MaterialBatch_projectId_materialId_code_key" ON "MaterialBatch"("projectId", "materialId", "code");

-- AddForeignKey
ALTER TABLE "Area" ADD CONSTRAINT "Area_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelVersion" ADD CONSTRAINT "ModelVersion_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelComponent" ADD CONSTRAINT "ModelComponent_modelVersionId_fkey" FOREIGN KEY ("modelVersionId") REFERENCES "ModelVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverableVersion" ADD CONSTRAINT "DeliverableVersion_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverableModel" ADD CONSTRAINT "DeliverableModel_deliverableVersionId_areaId_fkey" FOREIGN KEY ("deliverableVersionId", "areaId") REFERENCES "DeliverableVersion"("id", "areaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverableModel" ADD CONSTRAINT "DeliverableModel_modelVersionId_areaId_fkey" FOREIGN KEY ("modelVersionId", "areaId") REFERENCES "ModelVersion"("id", "areaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialBatch" ADD CONSTRAINT "MaterialBatch_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialBatch" ADD CONSTRAINT "MaterialBatch_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

