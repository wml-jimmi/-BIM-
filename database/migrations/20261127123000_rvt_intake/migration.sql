-- CreateEnum
CREATE TYPE "RvtImportStatus" AS ENUM ('RECEIVED', 'CONVERTING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "RvtImport" (
    "id" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "discipline" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "sourceName" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "status" "RvtImportStatus" NOT NULL DEFAULT 'RECEIVED',
    "message" TEXT,
    "apsUrn" TEXT,
    "modelVersionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RvtImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RvtImport_modelVersionId_key" ON "RvtImport"("modelVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "RvtImport_areaId_code_version_key" ON "RvtImport"("areaId", "code", "version");

-- AddForeignKey
ALTER TABLE "RvtImport" ADD CONSTRAINT "RvtImport_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RvtImport" ADD CONSTRAINT "RvtImport_modelVersionId_fkey" FOREIGN KEY ("modelVersionId") REFERENCES "ModelVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

