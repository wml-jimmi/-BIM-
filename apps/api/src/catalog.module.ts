import { BadRequestException, Body, ConflictException, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import { catalogFormat, exportCatalogFile, maxCatalogFileBytes, maxCatalogRows, readCatalogFile, type CatalogKind } from './catalog-files';
import { Actor, log, type User } from './access';
import { Database, DatabaseModule } from './database.module';
import { fields, validCode, validName, writeError } from './record-input';

import { parseMaterialUsage } from './material-usage';

const materialPreview = { id: true, code: true, name: true, unit: true } as const;
const standardPreview = { id: true, code: true, name: true, revision: true } as const;
const materialView = { ...materialPreview, usage:true, category: true, specification: true, _count: { select: { batches: true } } } as const;
const typeView = {
  id: true, code: true, name: true, category: true, notes: true,
  materials: { select: materialPreview, orderBy: { code: 'asc' } },
  standards: { select: standardPreview, orderBy: [{ code: 'asc' }, { revision: 'desc' }] },
} satisfies Prisma.ComponentTypeSelect;

function optionalText(value: unknown, label: string, limit: number) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > limit || /[\u0000]/.test(value)) {
    throw new BadRequestException(label + '应为不超过 ' + limit + ' 个字符的文本。');
  }
  return value.trim() || null;
}

function standardCode(value: unknown) {
  const code = typeof value === 'string' ? value.trim().toUpperCase().replace(/ +/g, ' ') : '';
  if (!/^[A-Z0-9][A-Z0-9 /._-]{1,39}$/.test(code)) {
    throw new BadRequestException('规范编号需为 2–40 位字符，以字母或数字开头，可含空格、斜线、点、横线及下划线。');
  }
  return code;
}

function references(value: unknown, label: string): { id: string }[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
    throw new BadRequestException(label + '引用无效。请从列表重新选择。');
  }
  return [...new Set(value.map((id: string) => id.toLowerCase()))].map((id) => ({ id }));
}

function materialFields(body: Record<string, unknown>) {
  return {
    name: validName(body.name, '材料名称'),
    unit: validName(body.unit, '计量单位'),
    usage:parseMaterialUsage(body.usage),
    category: optionalText(body.category, '分类', 40),
    specification: optionalText(body.specification, '规格说明', 300),
  };
}

function materialKind(raw: string): CatalogKind {
  if (raw !== 'materials' && raw !== 'standards' && raw !== 'components') throw new BadRequestException('资料类型无效。');
  return raw;
}
async function storeRevision(tx: Prisma.TransactionClient, user: User, kind: CatalogKind, result: { id: string }) {
  await tx.catalogRevision.create({ data: { kind, recordId: result.id, snapshot: JSON.parse(JSON.stringify(result)), actorId: user.id } });
}
async function saveInitialRevision(tx: Prisma.TransactionClient, user: User, kind: CatalogKind, row: {id:string}) {
  if (!(await tx.catalogRevision.count({ where: { kind, recordId: row.id } }))) await storeRevision(tx,user,kind,row);
}

async function change<T extends {id:string}>(db: Database, user: User, kind: CatalogKind, write: (tx: Prisma.TransactionClient) => Promise<T>, id?: string) {
  return db.$transaction(async (tx) => {
    if (id) {
      const table = { materials: 'Material', standards: 'StandardRevision', components: 'ComponentType' }[kind];
      await tx.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw('"' + table + '"')} WHERE id=${id}::uuid FOR UPDATE`);
      const before = kind === 'materials' ? await tx.material.findUnique({ where: {id}, select: materialView })
        : kind === 'standards' ? await tx.standardRevision.findUnique({ where: {id} }) : await tx.componentType.findUnique({ where: {id}, select: typeView });
      if (before) await saveInitialRevision(tx,user,kind,before);
    }
    const result = await write(tx);
    if (id) {
      const impact = impactFor();
      impact[kind].add(id);
      await invalidateModelTakeoff(tx,impact);
    }
    await storeRevision(tx,user,kind,result);
    await log(tx,user,id ? '更新基础资料' : '录入基础资料', result.id, kind);
    return result;
  });
}

type Impact = { materials: Set<string>; standards: Set<string>; components: Set<string> };
const impactFor = (): Impact => ({ materials: new Set(), standards: new Set(), components: new Set() });

async function invalidateModelTakeoff(tx: Prisma.TransactionClient, impact: Impact) {
  const filters: Prisma.ComponentTypeWhereInput[] = [];
  if (impact.materials.size) filters.push({ materials: { some: { id: { in: [...impact.materials] } } } });
  if (impact.standards.size) filters.push({ standards: { some: { id: { in: [...impact.standards] } } } });
  if (impact.components.size) filters.push({ id: { in: [...impact.components] } });
  if (filters.length) {
    await tx.modelVersion.updateMany({
      where: { components: { some: { componentType: { OR: filters } } } },
      data: { ifcTakeoff: Prisma.DbNull },
    });
  }
}

function sameFields(before: object, after: Record<string, unknown>) {
  return Object.entries(after).every(([key,value]) => (before as Record<string, unknown>)[key] === value);
}

function referenceList(value: unknown): unknown[] {
  if (value === '' || value === null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    if (!value.startsWith('[')) return value.split(/[\r\n,，;；]+/).map(text => text.trim()).filter(Boolean);
    try {
      const refs = JSON.parse(value);
      if (Array.isArray(refs)) return refs;
    } catch { /* handled below */ }
  }
  throw new BadRequestException('关联列表需要填写编码，多个编码用分号隔开。');
}

function materialReferences(raw: unknown) {
  return [...new Set(referenceList(raw).map(value => validCode(
    typeof value === 'string' ? value : fields(value).code, '关联材料编码',
  )))].sort();
}

function standardReferences(raw: unknown) {
  const refs = new Map<string, {code: string; revision: string}>();
  for (const value of referenceList(raw)) {
    const at = typeof value === 'string' ? value.indexOf('@') : -1;
    const code = standardCode(at >= 0 ? (value as string).slice(0, at) : fields(value).code);
    const revision = validName(at >= 0 ? (value as string).slice(at + 1) : fields(value).revision, '关联规范版本');
    refs.set(JSON.stringify([code, revision]), {code, revision});
  }
  return [...refs.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,row])=>row);
}

function sameList<T>(before: T[], after: T[]) {
  return JSON.stringify(before) === JSON.stringify(after);
}

async function applyCatalogRow(tx: Prisma.TransactionClient, kind: CatalogKind, input: unknown, seen: Set<string>) {
  const row = fields(input);
  const code = kind === 'standards' ? standardCode(row.code) : validCode(row.code, '资料编码');
  const revision = kind === 'standards' ? validName(row.revision,'规范版本') : '';
  const key = JSON.stringify([code, revision]);
  if (seen.has(key)) throw new BadRequestException('相同资料编码或规范版本重复出现。');
  seen.add(key);

  if (kind === 'materials') {
    const before = await tx.material.findUnique({ where: { code }, select: materialView });
    const data = materialFields({ ...before, ...row });
    if (!before) return { result: await tx.material.create({ data: { code, ...data }, select: materialView }) };
    if (sameFields(before, data)) return { before };
    if (before.unit !== data.unit && before._count.batches) throw new ConflictException('此材料已有物料批次，计量单位需要保留。');
    const result = await tx.material.update({
      where: { id: before.id, OR: [{ unit: data.unit }, { batches: { none: {} } }] },
      data, select: materialView,
    });
    return { before, result };
  }

  if (kind === 'standards') {
    const before = await tx.standardRevision.findUnique({ where: { code_revision: { code, revision } } });
    const fields = { ...before, ...row };
    const data = { name: validName(fields.name,'规范名称'), notes: optionalText(fields.notes,'适用说明',300) };
    if (!before) return { result: await tx.standardRevision.create({ data: { code, revision, ...data } }) };
    if (sameFields(before, data)) return { before };
    return { before, result: await tx.standardRevision.update({ where: { id: before.id }, data }) };
  }

  const before = await tx.componentType.findUnique({ where: { code }, select: typeView });
  const inputFields = { ...before, ...row };
  const data = {
    name: validName(inputFields.name, '构件类型名称'),
    category: optionalText(inputFields.category, '分类', 40),
    notes: optionalText(inputFields.notes, '说明', 300),
  };
  const oldMaterials = materialReferences(before?.materials ?? []);
  const oldStandards = standardReferences(before?.standards ?? []);
  const materials = row.materials === undefined ? oldMaterials : materialReferences(row.materials);
  const standards = row.standards === undefined ? oldStandards : standardReferences(row.standards);
  const [materialCount, standardCount] = await Promise.all([
    materials.length ? tx.material.count({ where: { code: { in: materials } } }) : 0,
    standards.length ? tx.standardRevision.count({ where: { OR: standards } }) : 0,
  ]);
  if (materialCount !== materials.length || standardCount !== standards.length) {
    throw new BadRequestException('所关联的材料编码或规范版本不存在。');
  }
  const materialLinks = materials.map(code => ({ code }));
  const standardLinks = standards.map(({ code, revision }) => ({ code_revision: { code, revision } }));
  if (!before) return { result: await tx.componentType.create({
    data: { code, ...data, materials: { connect: materialLinks }, standards: { connect: standardLinks } },
    select: typeView,
  }) };
  const materialsChanged = !sameList(oldMaterials, materials);
  const standardsChanged = !sameList(oldStandards, standards);
  if (sameFields(before, data) && !materialsChanged && !standardsChanged) return { before };
  const result = await tx.componentType.update({
    where: { id: before.id },
    data: {
      ...data,
      ...(materialsChanged ? { materials: { set: materialLinks } } : {}),
      ...(standardsChanged ? { standards: { set: standardLinks } } : {}),
    },
    select: typeView,
  });
  return { before, result };
}

@Controller('catalog')
class CatalogController {
  constructor(private readonly database: Database) {}

  @Get('materials')
  materials() {
    return this.database.material.findMany({ orderBy: { code: 'asc' }, select: materialView });
  }

  @Post('materials')
  async createMaterial(@Actor() user: User, @Body() value: unknown) {
    const body = fields(value);
    try {
      return await change(this.database,user,'materials',(tx) => tx.material.create({
        data: { ...materialFields(body), code: validCode(body.code, '材料编码') }, select: materialView,
      }));
    } catch (error) {
      writeError(error, '材料编码已存在。', '材料不存在。');
    }
  }

  @Patch('materials/:id')
  async updateMaterial(@Actor() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const data = materialFields(fields(value));
    try {
      return await change(this.database,user,'materials',(tx) => tx.material.update({
        where: { id, OR: [{ unit: data.unit }, { batches: { none: {} } }] },
        data, select: materialView,
      }),id);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        const material = await this.database.material.findUnique({ where: { id }, select: { id: true } });
        if (material) throw new ConflictException('此材料已有物料批次，计量单位需要保留。');
      }
      writeError(error, '材料编码已存在。', '材料不存在。');
    }
  }

  @Get('standards')
  standards() {
    return this.database.standardRevision.findMany({ orderBy: [{ code: 'asc' }, { revision: 'desc' }] });
  }

  @Post('standards')
  async createStandard(@Actor() user: User, @Body() value: unknown) {
    const body = fields(value);
    try {
      return await change(this.database,user,'standards',(tx) => tx.standardRevision.create({ data: {
        code: standardCode(body.code),
        revision: validName(body.revision, '规范版本'),
        name: validName(body.name, '规范名称'),
        notes: optionalText(body.notes, '适用说明', 300),
      } }));
    } catch (error) {
      writeError(error, '该规范编号与版本已存在。', '规范版本不存在。');
    }
  }

  @Patch('standards/:id')
  async updateStandard(@Actor() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const body = fields(value);
    try {
      return await change(this.database,user,'standards',(tx) => tx.standardRevision.update({
        where: { id },
        data: { name: validName(body.name, '规范名称'), notes: optionalText(body.notes, '适用说明', 300) },
      }),id);
    } catch (error) {
      writeError(error, '该规范编号与版本已存在。', '规范版本不存在。');
    }
  }

  @Get('components')
  componentTypes() {
    return this.database.componentType.findMany({ orderBy: { code: 'asc' }, select: typeView });
  }

  private async typeFields(body: Record<string, unknown>) {
    const name = validName(body.name, '构件类型名称');
    const category = optionalText(body.category, '分类', 40);
    const notes = optionalText(body.notes, '用途说明', 300);
    const materials = references(body.materialIds, '材料');
    const standards = references(body.standardIds, '规范版本');
    const [materialCount, standardCount] = await Promise.all([
      materials.length ? this.database.material.count({ where: { id: { in: materials.map(({ id }) => id) } } }) : 0,
      standards.length ? this.database.standardRevision.count({ where: { id: { in: standards.map(({ id }) => id) } } }) : 0,
    ]);
    if (materialCount !== materials.length || standardCount !== standards.length) {
      throw new BadRequestException('部分材料或规范版本已不存在。请刷新后重新选择。');
    }
    return { name, category, notes, materials, standards };
  }

  @Post('components')
  async createType(@Actor() user: User, @Body() value: unknown) {
    const body = fields(value);
    const code = validCode(body.code, '构件类型编码');
    const { materials, standards, ...data } = await this.typeFields(body);
    try {
      return await change(this.database,user,'components',(tx) => tx.componentType.create({
        data: { ...data, code, materials: { connect: materials }, standards: { connect: standards } },
        select: typeView,
      }));
    } catch (error) {
      writeError(error, '构件类型编码已存在。', '所选的材料或规范版本已不存在。');
    }
  }

  @Patch('components/:id')
  async updateType(@Actor() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const body = fields(value);
    const { materials, standards, ...data } = await this.typeFields(body);
    try {
      return await change(this.database,user,'components',(tx) => tx.componentType.update({
        where: { id },
        data: {
          ...data,
          ...(body.materialIds !== undefined ? { materials: { set: materials } } : {}),
          ...(body.standardIds !== undefined ? { standards: { set: standards } } : {}),
        },
        select: typeView,
      }),id);
    } catch (error) {
      writeError(error, '构件类型编码已存在。', '该构件类型或所选引用已不存在。');
    }
  }

  @Get('history/:kind/:id')
  history(@Param('kind') raw: string, @Param('id', ParseUUIDPipe) recordId: string) {
    return this.database.catalogRevision.findMany({ where: { kind: materialKind(raw), recordId }, orderBy: [{createdAt:'desc'},{id:'desc'}] });
  }


  @Get('export/:kind')
  async exportData(@Param('kind') raw: string, @Query('format') value = 'xlsx') {
    const kind = materialKind(raw);
    const format = catalogFormat(value);
    const rows = await (kind === 'materials' ? this.materials() : kind === 'standards' ? this.standards() : this.componentTypes());
    const file = await exportCatalogFile(kind, rows, format);
    return new StreamableFile(file.bytes, { type: file.type, disposition: 'attachment; filename="' + kind + '.' + format + '"' });
  }

  @Post('transfer/:kind')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxCatalogFileBytes, files: 1, fields: 0 } }))
  async transfer(@Actor() user: User, @Param('kind') raw: string, @UploadedFile() file?: { originalname: string; buffer: Buffer }) {
    if (!file) throw new BadRequestException('请选择要导入的资料文件。');
    const kind = materialKind(raw);
    const format = catalogFormat(file.originalname.toLowerCase().split('.').at(-1));
    const rows = await readCatalogFile(kind, file.buffer, format);
    if (!rows.length || rows.length > maxCatalogRows) throw new BadRequestException('每次请选择 1–' + maxCatalogRows + ' 条资料。');
    try {
      return await this.database.$transaction(async (tx) => {
        const counts = { count: rows.length, created: 0, updated: 0, unchanged: 0 };
        const seen = new Set<string>();
        const impact = impactFor();
        for (const row of rows) {
          try {
            const { before, result } = await applyCatalogRow(tx, kind, row.data, seen);
            if (!result) { counts.unchanged++; continue; }
            if (before) {
              await saveInitialRevision(tx,user,kind,before);
              impact[kind].add(result.id);
              counts.updated++;
            } else counts.created++;
            await storeRevision(tx,user,kind,result);
          } catch (cause) {
            const location = format === 'json' ? '第 ' + row.line + ' 条' : '第 ' + row.line + ' 行';
            if (cause instanceof BadRequestException || cause instanceof ConflictException) {
              throw new BadRequestException(location + ' · ' + cause.message);
            }
            if (cause instanceof Prisma.PrismaClientKnownRequestError && ['P2002','P2025','P2018'].includes(cause.code)) {
              throw new BadRequestException(location + ' · 编码重复、所关联的材料或规范不存在，或资料已变化。');
            }
            throw cause;
          }
        }
        await invalidateModelTakeoff(tx,impact);
        await log(tx,user,'批量维护基础资料',kind,'新增 ' + counts.created + '，更新 ' + counts.updated + '，未变化 ' + counts.unchanged);
        return counts;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 45000 });
    } catch (cause) {
      if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2034') {
        throw new ConflictException('有其他操作正在更新基础资料，请重试本次导入。');
      }
      throw cause;
    }
  }

  @Post('import/:kind')
  async import(@Actor() user: User, @Param('kind') raw: string, @Body() value: unknown) {
    const kind = materialKind(raw);
    const { records } = fields(value);
    if (!Array.isArray(records) || !records.length || records.length > 100) throw new BadRequestException('请提交 1–100 条资料。');
    try {
      return await this.database.$transaction(async (tx) => {
        for (const entry of records) {
          const row = fields(entry);
          const result = kind === 'materials'
            ? await tx.material.create({ data: { code: validCode(row.code, '材料编码'), ...materialFields(row) }, select: materialView })
            : kind === 'standards'
            ? await tx.standardRevision.create({ data: { code: standardCode(row.code), revision: validName(row.revision,'规范版本'), name:validName(row.name,'规范名称'), notes:optionalText(row.notes,'适用说明',300) } })
            : await tx.componentType.create({ data: { code: validCode(row.code,'构件类型编码'), name:validName(row.name,'构件类型名称'),
              category:optionalText(row.category,'分类',40), notes:optionalText(row.notes,'说明',300),
              materials: { connect: Array.isArray(row.materials) ? row.materials.map((item) => ({code:validCode(fields(item).code,'材料编码')})) : [] },
              standards: { connect: Array.isArray(row.standards) ? row.standards.map((item) => ({code_revision:{code:standardCode(fields(item).code),revision:validName(fields(item).revision,'规范版本')}})) : [] },
            }, select: typeView });
          await storeRevision(tx,user,kind,result);
        }
        await log(tx,user,'批量导入资料',kind,String(records.length));
        return { count: records.length };
      });
    } catch (error) {
      writeError(error, '存在重复编码或版本，整批未导入。', '有材料或规范引用不存在，整批未导入。');
    }
  }
}

@Module({ imports: [DatabaseModule], controllers: [CatalogController] })
export class CatalogModule {}
