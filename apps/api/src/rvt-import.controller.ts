import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, PayloadTooLargeException, Post, ServiceUnavailableException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { randomUUID } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Database } from './database.module';
import { designArea } from './design-scope';
import { downloadFile, fileName, type DesignUpload, withRvtOriginal } from './design-files';

import { fields, validCode, validName, writeError } from './record-input';
import { apsReady } from './rvt-aps';
import { maxConvertedIfcBytes, maxRvtBytes, mib, RvtStageError } from './rvt-limits';
import { localRvtReady } from './rvt-local';
import { RvtQueue, rvtJobView } from './rvt-queue.service';

const staging = resolve('.local', 'rvt-intake');
type DiskUpload = { originalname: string; path: string; size: number };
type StorageCallback = (error: Error | null, path: string) => void;
const multer = require('multer') as {
  diskStorage(options: { destination: (request: unknown, file: unknown, callback: StorageCallback) => void;
    filename: (request: unknown, file: unknown, callback: StorageCallback) => void }): object;
};
const storage = multer.diskStorage({
  destination: (_request, _file, callback) => {
    void mkdir(staging, { recursive: true }).then(() => callback(null, staging), (error: Error) => callback(error, ''));
  },
  filename: (_request, _file, callback) => callback(null, randomUUID() + '.part'),
});

const disciplines = ['建筑', '结构', '机电', '幕墙', '其他'];
const phases = ['阶段模型', '竣工模型'];


@Controller('bim/:project/areas/:area/rvt-imports')
export class RvtImportController {
  constructor(private readonly db: Database, private readonly queue: RvtQueue) {}

  private async getJob(project: string, area: string, id: string) {
    const { id: areaId } = await designArea(this.db, project, area);
    const item = await this.db.rvtImport.findFirst({ where: { id, areaId } });
    if (!item) throw new NotFoundException('该区域找不到此 RVT 原件。');
    return item;
  }

  @Get()
  async jobs(@Param('project') project: string, @Param('area') area: string) {
    const { id: areaId } = await designArea(this.db, project, area);
    const jobs = await this.db.rvtImport.findMany({ where: { areaId }, orderBy: { createdAt: 'desc' }, select: rvtJobView });
    return { jobs, apsAvailable: apsReady(), localAvailable: localRvtReady(), maxRvtBytes, maxConvertedIfcBytes };
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { storage, limits: { fileSize: maxRvtBytes + 1, files: 1, fields: 6, fieldSize: 256 } }))
  async create(@Param('project') project: string, @Param('area') area: string, @Body() value: unknown, @UploadedFile() file?: DiskUpload) {
    if (!file) throw new BadRequestException('请上传 RVT 原件。');
    try { return await this.receive(project, area, value, file); }
    finally { await unlink(file.path).catch(() => undefined); }
  }

  private async receive(project: string, area: string, value: unknown, file: DiskUpload) {
    if (file.size > maxRvtBytes) throw new PayloadTooLargeException('RVT 单文件上限为 300 MiB。');
    const sourceName = fileName(file, '.rvt');
    const prefix = Buffer.alloc(8);
    const source = await open(file.path, 'r');
    try { await source.read(prefix, 0, prefix.length, 0); }
    finally { await source.close(); }
    if (prefix.toString('hex') !== 'd0cf11e0a1b11ae1' || file.size < 4096) {
      throw new BadRequestException('请选择 Revit 项目原件。链接项目请先解压，单独上传 RVT。');
    }
    const body = fields(value);
    const code = validCode(body.code, '模型编码');
    const name = validName(body.name, '模型名称');
    const version = typeof body.version === 'string' && /^[1-9]\d{0,5}$/.test(body.version) ? Number(body.version) : 0;
    const discipline = typeof body.discipline === 'string' ? body.discipline : '';
    const provider = this.queue.provider(body.approved === 'true');
    const phase = typeof body.phase === 'string' ? body.phase : '';
    if (!version || !disciplines.includes(discipline) || !phases.includes(phase)) {
      throw new BadRequestException('请填写版本号、专业和交付阶段。');
    }
    const { id: areaId } = await designArea(this.db, project, area);
    if (await this.db.modelVersion.findUnique({ where: { areaId_modelCode_version: { areaId, modelCode: code, version } }, select: { id: true } })) {
      throw new ConflictException('已有相同模型编码及版本。');
    }
    try {
      return await withRvtOriginal(file.path, (sourceKey) => this.db.rvtImport.create({
        data: { areaId, code, name, version, discipline, phase, sourceName, sourceKey, bytes: file.size,
          status: provider ? 'CONVERTING' : 'RECEIVED', conversionProvider: provider,
          conversionNextAt: provider ? new Date() : null }, select: rvtJobView,
      }));
    } catch (error) {
      writeError(error, '已有相同模型编码及版本的 RVT 接收记录。', '区域不存在。');
    }
  }

  @Get(':id/source')
  async source(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const item = await this.getJob(project, area, id);
    return downloadFile(item.sourceKey, item.sourceName);
  }

  @Post(':id/ifc')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxConvertedIfcBytes + 1, files: 1, fields: 0 } }))
  async attach(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: DesignUpload) {
    const item = await this.getJob(project, area, id);
    if (item.modelVersionId) throw new ConflictException('该 RVT 已可查看。');
    if (item.status === 'CONVERTING') {
      throw new ConflictException('转换正在处理中，请等待结果。');
    }
    if (!file) throw new BadRequestException('请选择这份 RVT 导出的 IFC。');
    if (file.buffer.length > maxConvertedIfcBytes) throw new PayloadTooLargeException('配套 IFC 的上传上限为 ' + maxConvertedIfcBytes / mib + ' MiB。');
    try { return await this.queue.ingest(id, file.buffer, fileName(file, '.ifc')); }
    catch (error) {
      if (error instanceof RvtStageError && error.stage === 'IFC_PARSE') throw new BadRequestException('三维解析失败：' + error.message);
      throw error;
    }
  }

  @Post(':id/aps')
  async convert(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const item = await this.getJob(project, area, id);
    if (!apsReady()) throw new ServiceUnavailableException('当前服务未配置 Autodesk 转换。');
    if (fields(value).approved !== true) throw new BadRequestException('请确认允许将此模型交给 Autodesk 云端转换。');
    return this.queue.schedule(item.id, 'APS');
  }

  @Post(':id/local')
  async local(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const item = await this.getJob(project, area, id);
    return this.queue.schedule(item.id, 'LOCAL');
  }

  @Post(':id/refresh')
  async refresh(@Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const item = await this.getJob(project, area, id);
    return this.db.rvtImport.findUniqueOrThrow({ where: { id: item.id }, select: rvtJobView });
  }
}
