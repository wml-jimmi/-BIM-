import { BadRequestException, Body, ConflictException, Controller, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lockArea } from './approvals';
import { createHash } from 'node:crypto';
import { Database, DatabaseModule } from './database.module';
import { designArea, optionalDesignText } from './design-scope';
import { fields } from './record-input';

type Part = {
  code: string; name: string; ifcGlobalId: string | null; amount: number | null; problem: string | null;
  input: { group: string; name: string; value: number; unit: string | null; source: string; method: string | null } | null;
};
type Material = { code: string; name: string; unit: string; specification: string | null };
type FrozenModel = {
  id: string; modelCode: string; name: string; version: number;
  estimate: {
    confirmedAt?: string; unmapped: number; excludedMapped: number; issues: number;
    rows: {
      material: Material; type: { code: string; name: string };
      rule: { quantityKey: string }; total: number | null; count: number; details: Part[];
    }[];
  };
};
type Source = {
  modelId: string; modelCode: string; modelName: string; modelVersion: number; typeCode: string; typeName: string;
  quantityKey: string; total: number | null; count: number; details: Part[];
};
type Group = { key: string; material: Material; total: Prisma.Decimal | null; sources: Source[] };

const releaseSummary = { id: true, serialNo: true, code: true, title: true, version: true, status: true } as const;
const draftView = { id: true, serialNo: true, revision: true, note: true, lines: true, updatedAt: true } as const;
const releaseDetail = {
  ...releaseSummary, bimTakeoff: true, _count: { select: { models: true } },
  procurementDraft: { select: draftView },
} satisfies Prisma.DeliverableVersionSelect;
type Release = Prisma.DeliverableVersionGetPayload<{ select: typeof releaseDetail }>;

export function materialKey(code: string, specification: string | null | undefined, unit: string) {
  return createHash('sha256').update(JSON.stringify([code,specification ?? null,unit])).digest('hex');
}

export function quantities(release: Pick<Release,'bimTakeoff'|'_count'>) {
  const models = Array.isArray(release.bimTakeoff)
    ? (release.bimTakeoff as unknown as FrozenModel[]).filter(({ estimate }) => estimate?.confirmedAt && Array.isArray(estimate.rows))
    : [];
  const groups = new Map<string, Group>();
  let unmapped = 0;
  let excluded = 0;
  let issues = 0;
  for (const model of models) {
    unmapped += model.estimate.unmapped;
    excluded += model.estimate.excludedMapped;
    issues += model.estimate.issues;
    for (const row of model.estimate.rows) {
      const { code, specification, unit } = row.material;
      const key = materialKey(code,specification,unit);
      const group = groups.get(key) ?? { key, material: row.material, total: null, sources: [] };
      if (row.total !== null && Number.isFinite(row.total)) {
        group.total = (group.total ?? new Prisma.Decimal(0)).plus(row.total);
      }
      group.sources.push({
        modelId: model.id, modelCode: model.modelCode, modelName: model.name, modelVersion: model.version,
        typeCode: row.type.code, typeName: row.type.name, quantityKey: row.rule.quantityKey, total: row.total,
        count: row.count, details: row.details,
      });
      groups.set(key, group);
    }
  }
  return {
    coverage: { linked: release._count.models, confirmed: models.length, unmapped, excluded, issues },
    lines: [...groups.values()].map(({ total, ...group }) => ({
      ...group, designQuantity: total?.toDecimalPlaces(6).toString() ?? null,
    })).sort((left, right) => left.material.code.localeCompare(right.material.code) || left.key.localeCompare(right.key)),
  };
}

function quantity(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,12}(?:\.\d{1,6})?$/.test(value) || new Prisma.Decimal(value).isNegative()) {
    throw new BadRequestException('物料计划量须为非负数，整数最多 12 位，小数最多 6 位。');
  }
  return new Prisma.Decimal(value);
}

@Controller('materials/:projectCode/areas/:areaCode/releases')
class MaterialsController {
  constructor(private readonly database: Database) {}

  @Get()
  async releases(@Param('projectCode') project: string, @Param('areaCode') area: string) {
    const { id } = await designArea(this.database, project, area);
    return this.database.$queryRaw`
      SELECT r.id, r."serialNo", r.code, r.title, r.version, r.status,
        CASE WHEN jsonb_typeof(r."bimTakeoff") = 'array' THEN jsonb_array_length(r."bimTakeoff") > 0 ELSE false END AS "hasTakeoff",
        d.id IS NOT NULL AS "hasDraft"
      FROM "DeliverableVersion" r LEFT JOIN "ProcurementDraft" d ON d."deliverableVersionId" = r.id
      WHERE r."areaId" = ${id}::uuid AND r.status IN ('PUBLISHED', 'SUPERSEDED')
      ORDER BY (r.status = 'PUBLISHED') DESC, r.code, r.version DESC
    `;
  }

  @Get(':id')
  async detail(@Param('projectCode') project: string, @Param('areaCode') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const { id: areaId } = await designArea(this.database, project, area);
    const release = await this.database.deliverableVersion.findFirst({
      where: { id, areaId, status: { in: ['PUBLISHED', 'SUPERSEDED'] } }, select: releaseDetail,
    });
    if (!release) throw new NotFoundException('该区域中找不到所选发布成果。');
    return {
      status: release.status, ...quantities(release), draft: release.procurementDraft,
    };
  }

  @Post(':id/draft')
  async save(@Param('projectCode') project: string, @Param('areaCode') area: string, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const body = fields(value);
    const { revision, lines: requested } = body;
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(requested)) {
      throw new BadRequestException('物料计划数据无效，请刷新页面后重试。');
    }
    const note = optionalDesignText(body.note, '草稿备注', 500);
    const { id: areaId } = await designArea(this.database, project, area);
    return this.database.$transaction(async (tx) => {
      await lockArea(tx, areaId);
      // Serialize draft writes with one another and with publication of a replacement release.
      await tx.$queryRaw`
        SELECT id FROM "DeliverableVersion" WHERE id = ${id}::uuid AND "areaId" = ${areaId}::uuid FOR NO KEY UPDATE
      `;
      const release = await tx.deliverableVersion.findFirst({ where: { id, areaId }, select: releaseDetail });
      if (!release || !['PUBLISHED', 'SUPERSEDED'].includes(release.status)) {
        throw new NotFoundException('该区域中找不到所选发布成果。');
      }
      if (release.status !== 'PUBLISHED') throw new ConflictException('此成果已被新版替代，可继续查询原物料计划。');
      const draft = release.procurementDraft;
      if (draft && await tx.stockDocument.count({ where: { draftId: draft.id, status: { in: ['PENDING','APPROVED'] } } })) {
        throw new ConflictException('已关联在审或生效的采购单。可在采购链路中查看原需求。');
      }
      if (revision !== (draft?.revision ?? 0)) throw new ConflictException('草稿已更新，请重新加载后核对再保存。');
      const eligible = quantities(release).lines.filter(({ designQuantity }) => designQuantity !== null && new Prisma.Decimal(designQuantity).greaterThan(0));
      if (!eligible.length) throw new BadRequestException('此成果没有可生成采购需求的有效算量。');
      if (requested.length !== eligible.length) throw new BadRequestException('请核对所选成果的采购需求行。');
      const byKey = new Map(requested.map((item) => {
        const line = fields(item);
        return [line.key, line];
      }));
      const lines = eligible.map(({ key, material, designQuantity }) => {
        const input = byKey.get(key);
        if (!input || designQuantity === null) throw new BadRequestException('采购需求材料与发布版算量不一致。');
        const requestedQuantity = quantity(input.requestedQuantity);
        const reason = optionalDesignText(input.reason, '调整原因', 200);
        if (!requestedQuantity.equals(designQuantity) && !reason) throw new BadRequestException(material.name + '的需求量已调整，请填写原因。');
        return { key, material, designQuantity, requestedQuantity: requestedQuantity.toString(), reason };
      });
      return draft
        ? tx.procurementDraft.update({ where: { id: draft.id }, data: { lines, note, revision: { increment: 1 } }, select: draftView })
        : tx.procurementDraft.create({ data: { deliverableVersionId: id, lines, note }, select: draftView });
    });
  }
}

@Module({ imports: [DatabaseModule], controllers: [MaterialsController] })
export class MaterialsModule {}
