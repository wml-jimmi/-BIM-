import { PrismaClient } from '@prisma/client';
import { readFile } from 'node:fs/promises';

process.loadEnvFile?.();
const prisma = new PrismaClient();
const demo = JSON.parse(await readFile(new URL('./fixtures/south-facade.json', import.meta.url), 'utf8'));

const catalog = JSON.parse(await readFile(new URL('./fixtures/catalog.json', import.meta.url), 'utf8'));

try {
  await prisma.$transaction(async (tx) => {
    const project = await tx.project.upsert({
      where: { code: demo.project.code },
      update: {},
      create: demo.project,
    });
    const area = await tx.area.upsert({
      where: { projectId_code: { projectId: project.id, code: demo.area.code } },
      update: {},
      create: { ...demo.area, projectId: project.id },
    });

    for (const item of demo.versions) {
      const { components, ...version } = item.model;
      const model = await tx.modelVersion.upsert({
        where: { areaId_modelCode_version: { areaId: area.id, modelCode: version.modelCode, version: version.version } },
        update: {},
        create: { ...version, areaId: area.id },
      });
      await tx.modelComponent.createMany({
        data: components.map((component) => ({ ...component, modelVersionId: model.id })),
        skipDuplicates: true,
      });
      const release = await tx.deliverableVersion.upsert({
        where: { areaId_code_version: { areaId: area.id, code: item.deliverable.code, version: item.deliverable.version } },
        update: {},
        create: { ...item.deliverable, areaId: area.id },
      });
      await tx.deliverableModel.upsert({
        where: { deliverableVersionId_modelVersionId: { deliverableVersionId: release.id, modelVersionId: model.id } },
        update: {},
        create: { deliverableVersionId: release.id, modelVersionId: model.id, areaId: area.id },
      });
    }

    const material = await tx.material.upsert({
      where: { code: demo.material.code },
      update: {},
      create: demo.material,
    });
    const standard = await tx.standardRevision.upsert({
      where: { code_revision: { code: catalog.standard.code, revision: catalog.standard.revision } },
      update: {},
      create: catalog.standard,
    });
    await tx.componentType.upsert({
      where: { code: catalog.component.code },
      update: {},
      create: {
        ...catalog.component,
        materials: { connect: { id: material.id } },
        standards: { connect: { id: standard.id } },
      },
    });
    await tx.materialBatch.upsert({
      where: { projectId_materialId_code: { projectId: project.id, materialId: material.id, code: demo.batch.code } },
      update: {},
      create: { ...demo.batch, projectId: project.id, materialId: material.id },
    });
  });
  console.log('Demo seed ready: ' + demo.project.code + ' / ' + demo.area.code + ' / ' + demo.batch.code);
} finally {
  await prisma.$disconnect();
}

