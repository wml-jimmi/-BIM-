import {
  BadRequestException, Body, ConflictException, Controller, Get, Headers, Injectable, Logger,
  NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Res, StreamableFile,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Actor, canPage, type User } from './access';
import { Database } from './database.module';
import { designArea } from './design-scope';
import { fields, validCode, validName } from './record-input';
import { previewChunk, storedPreview } from './ifc-preview-files';
import type { DesignUpload } from './design-files';

const partSize = 8 * 1024 * 1024;
const maxBytes = 1024 * 1024 * 1024;
const root = resolve('.local', 'rhino-models');
const execute = promisify(execFile);
type Registration = { modelId: string; east: number; north: number; up: number; rotation: number };
type RhinoRecord = {
  id: string; code: string; name: string; version: number; sourceName: string; size: number;
  status: 'uploading' | 'processing' | 'ready' | 'failed'; error?: string; createdAt: string; updatedAt?: string;
  registration?: Registration;
};

function atomicJson(path: string, value: unknown) {
  return atomicFile(path, JSON.stringify(value));
}
async function atomicFile(path: string, value: string | Buffer) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, value, { flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

@Injectable()
export class RhinoModels {
  private readonly pending = new Set<string>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly logger = new Logger(RhinoModels.name);
  private tail = Promise.resolve();

  async serial<T>(key: string, operation: () => Promise<T>) {
    const job = (this.locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(operation);
    this.locks.set(key, job);
    try { return await job; }
    finally { if (this.locks.get(key) === job) this.locks.delete(key); }
  }

  async get(path: string): Promise<RhinoRecord> {
    const value = await readFile(join(path, 'record.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new NotFoundException('施工详模记录不存在。');
      throw error;
    });
    return JSON.parse(value) as RhinoRecord;
  }

  save(path: string, record: RhinoRecord) {
    return atomicJson(join(path, 'record.json'), { ...record, updatedAt:new Date().toISOString() });
  }

  async list(areaPath: string) {
    const ids = await readdir(areaPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const rows = await Promise.all(ids.filter(id => /^[0-9a-f-]{36}$/.test(id)).map(id =>
      this.get(join(areaPath, id)).catch(error => {
        if (!(error instanceof NotFoundException)) throw error;
      }),
    ));
    return rows.flatMap(record => record ? [record] : []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async byAreaPath(path: string) {
    const rows = await this.list(path);
    for (const record of rows) if (record.status === 'processing') this.enqueue(join(path, record.id));
    return rows;
  }

  records(areaId: string) {
    return this.byAreaPath(join(root, areaId));
  }

  async received(path: string) {
    return (await readdir(path)).flatMap(name => /^part-\d+$/.test(name) ? [Number(name.slice(5))] : []);
  }

  enqueue(path: string) {
    if (this.pending.has(path)) return;
    this.pending.add(path);
    this.tail = this.tail.then(() => this.process(path)).catch(error => {
      this.logger.error('3DM 后台任务状态保存失败', error instanceof Error ? error.stack : String(error));
    }).finally(() => { this.pending.delete(path); });
  }

  private async process(path: string) {
    const record = await this.get(path);
    if (record.status !== 'processing') return;
    let stage = '原件合并';
    try {
      const source = join(path, 'original.3dm');
      if (!(await stat(source).catch(() => undefined))?.isFile()) {
        const temporary = join(path, 'original.incomplete');
        const total = Math.ceil(record.size / partSize);
        async function* chunks() {
          for (let index = 0; index < total; index++) yield* createReadStream(join(path, 'part-' + index));
        }
        await pipeline(chunks(), createWriteStream(temporary));
        if ((await stat(temporary)).size !== record.size) throw new Error('原件字节数与申报不符');
        await rename(temporary, source);
      }
      for (const index of await this.received(path)) await unlink(join(path, 'part-' + index));
      stage = '三维预览生成';
      await execute(process.execPath, ['--max-old-space-size=4096', resolve('scripts', 'rhino-preview.mjs'), source, path],
        { windowsHide: true, timeout: 25 * 60 * 1000, maxBuffer: 64 * 1024 });
      await this.save(path, { ...record, status: 'ready', error: undefined });
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr ?? '';
      const reason = /^3DM: (.+)$/m.exec(stderr)?.[1];
      this.logger.warn('3DM ' + record.id + ' ' + stage + '失败 ' + (reason ?? (error as NodeJS.ErrnoException).code ?? '子任务异常结束'));
      await this.save(path, { ...record, status: 'failed', error: stage + '失败。' + (reason ?? '请重试，若持续失败请查看服务日志。') });
    }
  }
}

@Controller('bim/:project/areas/:area/rhino-models')
export class RhinoController {
  constructor(private readonly database: Database, private readonly files: RhinoModels) {}

  private async path(project: string, area: string, id?: string) {
    const scope = await designArea(this.database, project, area);
    return id ? join(root, scope.id, id) : join(root, scope.id);
  }

  @Get()
  async list(@Param('project') project: string, @Param('area') area: string) {
    const path = await this.path(project, area);
    return this.files.byAreaPath(path);
  }

  @Post()
  async begin(@Param('project') project: string, @Param('area') area: string, @Body() input: unknown) {
    const body = fields(input);
    const code = validCode(body.code, '模型编码');
    const name = validName(body.name, '模型名称');
    const { version, size, sourceName } = body;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > 999999) throw new BadRequestException('请输入有效版本号。');
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 32 || size > maxBytes) throw new BadRequestException('3DM 原件需小于或等于 1 GiB。');
    if (typeof sourceName !== 'string' || sourceName.length > 180 || !/^[^\\/\x00-\x1f]+\.3dm$/i.test(sourceName)) throw new BadRequestException('请选择有效的 3DM 原件。');
    const areaPath = await this.path(project, area);
    return this.files.serial(areaPath, async () => {
      const existing = (await this.files.list(areaPath)).find(row => row.code === code && row.version === version);
      if (existing) {
        if (existing.status !== 'uploading' || existing.name !== name || existing.sourceName !== sourceName || existing.size !== size) {
          throw new ConflictException('该区域已有同编码同版本的施工详模。请查看已有记录或使用新版本号。');
        }
        return { ...existing, partSize, received: await this.files.received(join(areaPath, existing.id)) };
      }
      const record: RhinoRecord = { id: randomUUID(), code, name, version, size, sourceName, status: 'uploading', createdAt: new Date().toISOString() };
      const path = join(areaPath, record.id);
      await mkdir(path, { recursive: true });
      await this.files.save(path, record);
      return { ...record, partSize, received: [] };
    });
  }

  @Post(':id/parts/:part')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: partSize + 1, files: 1, fields: 0 } }))
  async part(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string,
    @Param('part', ParseIntPipe) index: number, @UploadedFile() file?: DesignUpload) {
    const path = await this.path(project, area, id);
    return this.files.serial(path, async () => {
      const record = await this.files.get(path);
      if (record.status !== 'uploading') throw new ConflictException('当前记录已提交转换。');
      const length = Math.min(partSize, record.size - index * partSize);
      if (!file || index < 0 || length <= 0 || file.buffer.length !== length) throw new BadRequestException('分片编号或长度不正确。');
      if (!index && !/^3D Geometry File Format\s+\d+/.test(file.buffer.subarray(0, 32).toString('ascii'))) {
        throw new BadRequestException('原件的文件头不是 Rhino 3DM 格式。');
      }
      await atomicFile(join(path, 'part-' + index), file.buffer);
      return { received: index };
    });
  }

  @Post(':id/finish')
  async finish(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const path = await this.path(project, area, id);
    return this.files.serial(path, async () => {
      const record = await this.files.get(path);
      if (record.status === 'ready' || record.status === 'processing') {
        if (record.status === 'processing') this.files.enqueue(path);
        return record;
      }
      if (!(await stat(join(path, 'original.3dm')).catch(() => undefined))?.isFile()) {
        const received = new Set(await this.files.received(path));
        const total = Math.ceil(record.size / partSize);
        if (Array.from({ length: total }, (_, index) => index).some(index => !received.has(index))) {
          throw new ConflictException('还有分片未上传，请选取相同原件继续。');
        }
      }
      const next = { ...record, status: 'processing' as const, error: undefined };
      await this.files.save(path, next);
      this.files.enqueue(path);
      return next;
    });
  }

  private async ready(project: string, area: string, id: string) {
    const path = await this.path(project, area, id);
    const record = await this.files.get(path);
    if (record.status !== 'ready') throw new ConflictException('三维预览尚未准备好。');
    return { path, record };
  }

  @Get(':id/preview')
  async preview(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const { path } = await this.ready(project, area, id);
    return JSON.parse(await readFile(join(path, 'preview.json'), 'utf8')) as object;
  }

  @Get(':id/layers/:layer')
  async layer(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string,
    @Param('layer', ParseIntPipe) layer: number, @Headers('accept-encoding') encoding: string | undefined,
    @Res({ passthrough: true }) response: { vary(name: string): void; setHeader(name: string, value: string): void }) {
    const { path } = await this.ready(project, area, id);
    const prefix = join(path, 'layer-' + layer);
    const acceptsGzip = (encoding ?? '').split(',').some(entry => {
      const [kind, quality] = entry.trim().toLowerCase().split(';');
      return kind === 'gzip' && (!quality || Number(quality.trim().replace(/^q=/, '')) > 0);
    });
    const file = prefix + (acceptsGzip ? '.bin.gz' : '.bin');
    const info = await this.fileInfo(file);
    response.vary('Accept-Encoding');
    if (acceptsGzip) response.setHeader('Content-Encoding', 'gzip');
    return new StreamableFile(createReadStream(file), { type: 'application/octet-stream', length: info.size });
  }

  private async fileInfo(file: string) {
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) throw new NotFoundException('文件不存在。');
    return info;
  }

  @Get(':id/source')
  async source(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const path = await this.path(project, area, id);
    const item = await this.files.get(path);
    const file = join(path, 'original.3dm');
    const info = await this.fileInfo(file);
    return new StreamableFile(createReadStream(file), { length: info.size,
      disposition: "attachment; filename*=UTF-8''" + encodeURIComponent(item.sourceName).replace(/['()]/g, char => '%' + char.charCodeAt(0).toString(16)) });
  }

  private async publishedModels(project: string, area: string) {
    const areaScope = await designArea(this.database, project, area);
    const scope = await this.database.area.findUniqueOrThrow({ where: { id:areaScope.id }, select: { id:true, building:true, projectId:true } });
    const siblings = scope.building?.trim() ? await this.database.area.findMany({
      where: { projectId: scope.projectId, building: scope.building }, select: { id: true, code: true },
    }) : [{ id: scope.id, code: area }];
    const models = await this.database.modelVersion.findMany({
      where: { areaId: { in: siblings.map(row => row.id) }, ifcPreviewKey: { not: null },
        deliverables: { some: { deliverableVersion: { status: 'PUBLISHED' } } } },
      select: { id: true, name: true, version: true, areaId: true, ifcPreviewKey: true },
      orderBy: [{ name: 'asc' }, { version: 'desc' }],
    });
    return models.map(model => ({ ...model, area: siblings.find(row => row.id === model.areaId)!.code }));
  }

  @Get(':id/published-ifc')
  async published(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.ready(project, area, id);
    const rows = await this.publishedModels(project, area);
    return rows.filter(row => this.mayViewIfc(user, project, row.area))
      .map(({ id, name, version, area }) => ({ id, name, version, area }));
  }

  private mayViewIfc(user: User, project: string, area: string) {
    return user.admin || canPage(user, 'bim.read', project, area, ['bim/viewer', 'bim/models'])
      || canPage(user, 'site.read', project, area, ['construction/model']);
  }

  @Post(':id/registration')
  async registration(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string, @Body() input: unknown) {
    const { path } = await this.ready(project, area, id);
    const body = fields(input);
    const { modelId, east, north, up, rotation } = body;
    if (body.confirmed !== true || typeof modelId !== 'string' ||
      ![east, north, up].every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e7) ||
      typeof rotation !== 'number' || !Number.isFinite(rotation) || Math.abs(rotation) > 360) {
      throw new BadRequestException('请填写已核对的坐标参数并确认。');
    }
    const item = (await this.publishedModels(project, area)).find(row => row.id === modelId && this.mayViewIfc(user, project, row.area));
    if (!item) throw new BadRequestException('请选择有权查看且仍在使用的同楼栋发布模型。');
    return this.files.serial(path, async () => {
      const record = await this.files.get(path);
      const next = { ...record, registration: { modelId, east: east as number, north: north as number, up: up as number, rotation } };
      await this.files.save(path, next);
      return next;
    });
  }

  @Get(':id/overlay')
  async overlay(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const { record } = await this.ready(project, area, id);
    const item = (await this.publishedModels(project, area)).find(row => row.id === record.registration?.modelId && this.mayViewIfc(user, project, row.area));
    if (!item?.ifcPreviewKey) throw new NotFoundException('目前没有有效的已配准发布模型。');
    const index = await storedPreview(item.ifcPreviewKey);
    if (index && !index.exteriorKey) throw new NotFoundException('发布模型暂无整栋 IFC 几何。');
    return previewChunk(item.ifcPreviewKey, index ? 'exterior' : undefined);
  }
}

