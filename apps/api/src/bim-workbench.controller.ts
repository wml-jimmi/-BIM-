import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Database } from './database.module';
import { designArea } from './design-scope';
import { readDesignJson } from './design-files';
import { storedPreview } from './ifc-preview-files';
import type { IfcAttributes } from './ifc-attributes';
import { estimate, mappedType, readRules } from './bim-takeoff';
import { fields, validCode } from './record-input';

const estimatedComponents = { code: true, name: true, ifcGlobalId: true, componentType: { select: mappedType } } as const;
const byCode = { code: 'asc' } as const;
type Client = Database | Prisma.TransactionClient;

async function attributesFor(key: string | null) {
  const data = await storedPreview(key);
  return data?.attributesKey ? readDesignJson<Record<string, IfcAttributes>>(data.attributesKey) : null;
}

async function lockModel(tx: Prisma.TransactionClient, id: string, areaId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ModelVersion" WHERE id = ${id}::uuid AND "areaId" = ${areaId}::uuid FOR UPDATE
  `;
  if (!rows.length) throw new NotFoundException('当前区域没有该模型版本。');
}

@Controller('bim/:project/areas/:area/models/:id')
export class BimWorkbenchController {
  constructor(private readonly database: Database) {}

  private async model(areaId: string, id: string, db: Client = this.database) {
    const result = await db.modelVersion.findFirst({
      where: { id, areaId },
      select: { id: true, name: true, modelCode: true, version: true, ifcPreviewKey: true, ifcTakeoff: true,
        components: { orderBy: byCode, select: estimatedComponents } },
    });
    if (!result?.ifcPreviewKey) throw new NotFoundException('当前区域没有该 IFC 版本。');
    return result;
  }

  @Get('attributes/:code')
  async attributes(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string, @Param('code') partCode: string) {
    const { id: areaId } = await designArea(this.database, project, area);
    const component = await this.database.modelComponent.findFirst({
      where: { code: partCode, modelVersion: { id, areaId } },
      select: { componentType: { select: mappedType }, modelVersion: { select: { ifcPreviewKey: true } } },
    });
    if (!component?.modelVersion.ifcPreviewKey) throw new NotFoundException('找不到当前模型版本中的构件。');
    const data = await attributesFor(component.modelVersion.ifcPreviewKey);
    return { info: data?.[partCode] ?? null, componentType: component.componentType, indexed: Boolean(data) };
  }

  @Patch('mapping')
  async mapping(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const body = fields(value);
    if (!Array.isArray(body.partCodes) || !body.partCodes.length || body.partCodes.length > 500) {
      throw new BadRequestException('一次可选择 1–500 个构件。');
    }
    const codes = [...new Set(body.partCodes.map((code: unknown) => validCode(code, '构件编码')))];
    const typeCode = body.typeCode === null ? null : validCode(body.typeCode, '构件类型编码');
    const { id: areaId } = await designArea(this.database, project, area);
    return this.database.$transaction(async (tx) => {
      await lockModel(tx, id, areaId);
      const model = await this.model(areaId, id, tx);
      const selected = model.components.filter(({ code }) => codes.includes(code));
      if (selected.length !== codes.length) throw new BadRequestException('部分构件不属于该模型版本。请刷新后重新选择。');
      const target = typeCode ? await tx.componentType.findUnique({ where: { code: typeCode }, select: { ...mappedType, id: true } }) : null;
      if (typeCode && !target) throw new NotFoundException('基础库没有这个构件类型。');
      const change = selected.filter(({ componentType }) => (componentType?.code ?? null) !== typeCode).map(({ code }) => code);
      if (change.length) {
        await tx.modelComponent.updateMany({ where: { modelVersionId: id, code: { in: change } }, data: { componentTypeId: target?.id ?? null } });
        await tx.modelVersion.update({ where: { id }, data: { ifcTakeoff: Prisma.DbNull } });
      }
      return { codes, changed: change.length, componentType: target };
    });
  }

  @Get('takeoff')
  async takeoff(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const { id: areaId } = await designArea(this.database, project, area);
    const model = await this.model(areaId, id);
    const attributeMap = await attributesFor(model.ifcPreviewKey) ?? {};
    const options = new Map<string, { type: NonNullable<(typeof model.components)[number]['componentType']>; quantities: Map<string, { key: string; name: string; group: string; count: number }>; parts: number }>();
    for (const part of model.components) {
      const type = part.componentType;
      if (!type) continue;
      const row = options.get(type.code) ?? { type, quantities: new Map(), parts: 0 };
      row.parts += 1;
      for (const { key, name, group } of attributeMap[part.code]?.quantities ?? []) {
        const current = row.quantities.get(key) ?? { key, name, group, count: 0 };
        current.count += 1;
        row.quantities.set(key, current);
      }
      options.set(type.code, row);
    }
    return {
      confirmed: model.ifcTakeoff,
      types: [...options.values()].map(({ quantities, ...row }) => ({ ...row, quantities: [...quantities.values()] })),
    };
  }

  @Post('takeoff')
  async estimateTakeoff(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const rules = readRules(value);
    const body = fields(value);
    if (body.confirm !== undefined && (typeof body.confirm !== 'string' || !/^[0-9a-f]{64}$/.test(body.confirm))) {
      throw new BadRequestException('请先运行试算。');
    }
    const { id: areaId } = await designArea(this.database, project, area);
    const calculate = async (db: Client) => {
      const model = await this.model(areaId, id, db);
      const attributes = await attributesFor(model.ifcPreviewKey);
      if (!attributes) throw new ConflictException('请先从 IFC 原件生成模型数据。');
      return estimate(rules, model.components, attributes);
    };
    if (!body.confirm) return calculate(this.database);
    return this.database.$transaction(async (tx) => {
      await lockModel(tx, id, areaId);
      const preview = await calculate(tx);
      if (preview.fingerprint !== body.confirm) throw new ConflictException('构件或基础数据已变化，请重新试算。');
      if (preview.issues) throw new BadRequestException('存在工程量缺失或单位不匹配，请核对后确认。');
      const confirmed = { ...preview, confirmedAt: new Date().toISOString() } satisfies Prisma.InputJsonObject;
      await tx.modelVersion.update({ where: { id }, data: { ifcTakeoff: confirmed } });
      return confirmed;
    });
  }

  @Get('compare')
  async compare(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const { id: areaId } = await designArea(this.database, project, area);
    const current = await this.model(areaId, id);
    const predecessor = await this.database.modelVersion.findFirst({
      where: { areaId, modelCode: current.modelCode, version: { lt: current.version }, ifcPreviewKey: { not: null } },
      orderBy: { version: 'desc' },
      select: { version: true, ifcPreviewKey: true, components: { select: { code: true, name: true, ifcGlobalId: true, ifcType: true } } },
    });
    if (!predecessor) return null;
    const parts = await this.database.modelComponent.findMany({
      where: { modelVersionId: id }, select: { code: true, name: true, ifcGlobalId: true, ifcType: true },
    });
    const [oldData, newData] = await Promise.all([attributesFor(predecessor.ifcPreviewKey), attributesFor(current.ifcPreviewKey)]);
    const compareAttributes = Boolean(oldData && newData);
    type Part = (typeof parts)[number];
    function grouped(items: Part[]) {
      const map = new Map<string, Part[]>();
      for (const part of items) {
        if (part.ifcGlobalId) map.set(part.ifcGlobalId, [...(map.get(part.ifcGlobalId) ?? []), part]);
      }
      return map;
    }
    const previous = grouped(predecessor.components);
    const latest = grouped(parts);
    function attributeSignature(data: IfcAttributes | undefined) {
      if (!data) return '';
      return JSON.stringify({
        ...data, materials: [...data.materials].sort(),
        properties: data.properties.map((row) => JSON.stringify(row)).sort(),
        quantities: data.quantities.map((row) => JSON.stringify(row)).sort(),
      });
    }
    const changes: { status: '新增' | '移除' | '信息变更'; name: string; id: string; part: string | null }[] = [];
    let ambiguous = [...parts, ...predecessor.components].filter(({ ifcGlobalId }) => !ifcGlobalId).length;
    let unchanged = 0;
    for (const key of new Set([...previous.keys(), ...latest.keys()])) {
      const before = previous.get(key) ?? [];
      const after = latest.get(key) ?? [];
      if (before.length > 1 || after.length > 1) { ambiguous += before.length + after.length; continue; }
      const [oldPart] = before;
      const [newPart] = after;
      if (!oldPart) changes.push({ status: '新增', name: newPart.name, id: key, part: newPart.code });
      else if (!newPart) changes.push({ status: '移除', name: oldPart.name, id: key, part: null });
      else if (oldPart.name !== newPart.name || oldPart.ifcType !== newPart.ifcType ||
        (compareAttributes && attributeSignature(oldData?.[oldPart.code]) !== attributeSignature(newData?.[newPart.code]))) {
        changes.push({ status: '信息变更', name: newPart.name, id: key, part: newPart.code });
      } else unchanged += 1;
    }
    return { previous: predecessor.version, current: current.version, compareAttributes, ambiguous, unchanged, changes };
  }
}

