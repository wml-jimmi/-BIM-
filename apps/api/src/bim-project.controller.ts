import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { Actor, canPage, type User } from './access';
import { RhinoModels } from './rhino.controller';
import { Database } from './database.module';

const inventoryPages = ['bim/records', 'bim/models'];

function formatOf(name: string | null) {
  const suffix = name?.split('.').at(-1)?.toUpperCase();
  return suffix === 'IFC' || suffix === 'IFCZIP' || suffix === 'JSON' ? suffix : '模型';
}

@Controller('bim/:project/inventory')
export class BimProjectController {
  constructor(private readonly db: Database, private readonly rhino: RhinoModels) {}

  @Get()
  async inventory(@Actor() user: User, @Param('project') project: string) {
    const record = await this.db.project.findUnique({ where: { code: project, deletedAt: null }, select: {
      areas: { select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } },
    } });
    if (!record) throw new NotFoundException('项目不存在。');
    const visible = record.areas.filter(area => canPage(user,'bim.read',project,area.code,inventoryPages));
    const ids = visible.map(area => area.id);
    const locations = new Map(visible.map(({ id, code, name }) => [id,{ code, name }]));
    const [models, jobs, details] = await Promise.all([
      this.db.modelVersion.findMany({
        where: { areaId: { in: ids }, rvtImport: null },
        select: {
          id: true, areaId: true, serialNo: true, modelCode: true, name: true, version: true, sourceName: true,
          ifcPreviewKey: true, _count: { select: { components: true } },
        },
      }),
      this.db.rvtImport.findMany({
        where: { areaId: { in: ids } },
        select: {
          id: true, areaId: true, serialNo: true, code: true, name: true, version: true,
          sourceName: true, discipline: true, phase: true, status: true, failureStage: true, message: true, updatedAt: true,
          modelVersion: { select: { id: true, ifcPreviewKey: true, _count: { select: { components: true } } } },
        },
      }),
      Promise.all(visible.map(async area => ({ areaId:area.id, rows:await this.rhino.records(area.id) }))),
    ]);
    const rhinoStatus = {uploading:'RECEIVED',processing:'CONVERTING',ready:'READY',failed:'FAILED'} as const;
    const rows = [
      ...jobs.map(row => ({
        id: row.id, modelId: row.modelVersion?.id ?? null, serialNo: row.serialNo,
        code: row.code, name: row.name, version: row.version, sourceName: row.sourceName, format: 'RVT',
        area: locations.get(row.areaId)!, discipline: row.discipline, phase: row.phase, status: row.status, failureStage: row.failureStage, message: row.message,
        updatedAt: row.updatedAt, components: row.modelVersion?._count.components ?? null,
        hasPreview: Boolean(row.modelVersion?.ifcPreviewKey),
      })),
      ...details.flatMap(({ areaId, rows }) => rows.map(row => ({
        id:row.id, modelId:null, serialNo:null, code:row.code, name:row.name, version:row.version,
        sourceName:row.sourceName, format:'3DM', phase:'施工详模', discipline:'幕墙', status:rhinoStatus[row.status],
        area:locations.get(areaId)!, message:row.error ?? null, updatedAt:new Date(row.updatedAt ?? row.createdAt),
        components:null, hasPreview:row.status==='ready',
      }))),
      ...models.map(row => ({
        id: row.id, modelId: row.id, serialNo: row.serialNo, code: row.modelCode, name: row.name,
        version: row.version, sourceName: row.sourceName, format: formatOf(row.sourceName),
        area: locations.get(row.areaId)!, discipline: null, phase: null, status: 'READY' as const,
        message: null, updatedAt: null, components: row._count.components, hasPreview: Boolean(row.ifcPreviewKey),
      })),
    ].sort((a,b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0)
      || (b.serialNo ?? '').localeCompare(a.serialNo ?? '') || a.code.localeCompare(b.code) || b.version - a.version);
    return { areas: visible.map(({ code, name }) => ({ code, name })), rows };
  }
}
