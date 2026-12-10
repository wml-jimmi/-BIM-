-- AlterTable
ALTER TABLE "Material" ADD COLUMN     "category" TEXT,
ADD COLUMN     "specification" TEXT;

-- CreateTable
CREATE TABLE "StandardRevision" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "notes" TEXT,

    CONSTRAINT "StandardRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComponentType" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "notes" TEXT,

    CONSTRAINT "ComponentType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_ComponentTypeToMaterial" (
    "A" UUID NOT NULL,
    "B" UUID NOT NULL,

    CONSTRAINT "_ComponentTypeToMaterial_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_ComponentTypeToStandardRevision" (
    "A" UUID NOT NULL,
    "B" UUID NOT NULL,

    CONSTRAINT "_ComponentTypeToStandardRevision_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "StandardRevision_code_revision_key" ON "StandardRevision"("code", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "ComponentType_code_key" ON "ComponentType"("code");

-- CreateIndex
CREATE INDEX "_ComponentTypeToMaterial_B_index" ON "_ComponentTypeToMaterial"("B");

-- CreateIndex
CREATE INDEX "_ComponentTypeToStandardRevision_B_index" ON "_ComponentTypeToStandardRevision"("B");

-- AddForeignKey
ALTER TABLE "_ComponentTypeToMaterial" ADD CONSTRAINT "_ComponentTypeToMaterial_A_fkey" FOREIGN KEY ("A") REFERENCES "ComponentType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ComponentTypeToMaterial" ADD CONSTRAINT "_ComponentTypeToMaterial_B_fkey" FOREIGN KEY ("B") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ComponentTypeToStandardRevision" ADD CONSTRAINT "_ComponentTypeToStandardRevision_A_fkey" FOREIGN KEY ("A") REFERENCES "ComponentType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ComponentTypeToStandardRevision" ADD CONSTRAINT "_ComponentTypeToStandardRevision_B_fkey" FOREIGN KEY ("B") REFERENCES "StandardRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

