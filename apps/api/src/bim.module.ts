import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { Actor, can, canPage, hasDesignAssignment, type User } from './access';
import { FileInterceptor } from '@nestjs/platform-express';

import { Prisma } from '@prisma/client';
import { Database, DatabaseModule } from './database.module';
import { designArea } from './design-scope';
import { readIfc } from './ifc-reader';
import { RvtImportController } from './rvt-import.controller';
import { RhinoController, RhinoModels } from './rhino.controller';
import { RvtQueue } from './rvt-queue.service';
import { maxIfcBytes, unwrapIfcArchive } from './ifc-archive';
import { downloadFile, fileName, readDesignFile, type DesignUpload, withFile } from './design-files';
import { previewChunk, previewIndex, storedPreview, withIfcPreview } from './ifc-preview-files';
import { BimWorkbenchController } from './bim-workbench.controller';
import { BimProjectController } from './bim-project.controller';
import { fields, validCode, validName, writeError } from './record-input';

type PreviewResponse = { vary(field: string): void; setHeader(name: string, value: string): void };

const modelView = {
  id: true, serialNo: true, modelCode: true, name: true, version: true, sourceName: true,
  rvtImport: { select: { id: true, sourceName: true, discipline: true, phase: true } },
  components: {
    orderBy: { code: 'asc' },
    select: {
      id: true, code: true, name: true, previewRow: true, previewColumn: true, ifcGlobalId: true, ifcType: true,
      componentType: { select: { code: true, name: true } },
    },
  },
} satisfies Prisma.ModelVersionSelect;

function gridPosition(input: unknown) {
  if (typeof input !== 'number' || !Number.isInteger(input) || input < 1 || input > 12) {
    throw new BadRequestException('演示构件的行列位置应为 1–12 的整数。');
  }
  return input;
}

function parseSample(file: Buffer) {
  let value: unknown;
  try {
    value = JSON.parse(file.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new BadRequestException('文件不是有效的演示模型 JSON，请下载页面上的样例。');
  }
  const data = fields(value);
  if (data.schemaVersion !== 1 || !Array.isArray(data.components) || data.components.length < 1 || data.components.length > 144) {
    throw new BadRequestException('请选择包含 1–144 个构件的 V1 格式演示模型 JSON。');
  }
  const codes = new Set<string>();
  const positions = new Set<string>();
  return data.components.map((part) => {
    const record = fields(part);
    const code = validCode(record.code, '构件编码');
    const name = validName(record.name, '构件名称');
    const previewRow = gridPosition(record.row);
    const previewColumn = gridPosition(record.column);
    const position = previewRow + ':' + previewColumn;
    if (codes.has(code) || positions.has(position)) {
      throw new BadRequestException('同一模型内不得重复使用构件编码或预览位置。');
    }
    codes.add(code);
    positions.add(position);
    const typeCode = record.componentTypeCode == null ? null : validCode(record.componentTypeCode, '构件类型编码');
    return { code, name, previewRow, previewColumn, typeCode };
  });
}

@Controller('bim/:projectCode/areas/:areaCode/models')
class BimController {
  constructor(private readonly database: Database) {}

  @Get()
  async models(@Actor() user: User, @Param('projectCode') projectCode: string, @Param('areaCode') areaCode: string) {
    const { id: areaId } = await designArea(this.database, projectCode, areaCode);
    return this.database.modelVersion.findMany({ where: { areaId, ...(can(user,'bim.read',projectCode,areaCode) || canPage(user,'design.write',projectCode,areaCode,['workflow/submission'],true) || hasDesignAssignment(user,projectCode,areaCode) ? {} : { deliverables: { some: { deliverableVersion: { status: 'PUBLISHED' } } } }) }, orderBy: [{ modelCode: 'asc' }, { version: 'desc' }], select: modelView });
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxIfcBytes, files: 1, fields: 3, fieldSize: 256 } }))
  async importModel(
    @Param('projectCode') projectCode: string,
    @Param('areaCode') areaCode: string,
    @Body() value: unknown,
    @UploadedFile() file?: DesignUpload,
  ) {
    if (!file) throw new BadRequestException('请选择 IFC、IFCZIP 或演示模型 JSON。');
    const body = fields(value);
    const modelCode = validCode(body.code, '模型编码');
    const name = validName(body.name, '模型名称');
    const version = typeof body.version === 'string' && /^[1-9]\d{0,5}$/.test(body.version) ? Number(body.version) : 0;
    if (!version) throw new BadRequestException('模型版本应为 1–999999 的整数。');
    const { id: areaId } = await designArea(this.database, projectCode, areaCode);
    if (/\.rvt$/i.test(file.originalname)) {
      throw new BadRequestException('请通过「导入与转换」中的 RVT 入口提交原件。');
    }
    if (await this.database.rvtImport.findUnique({ where: { areaId_code_version: { areaId, code: modelCode, version } }, select: { id: true } })) {
      throw new ConflictException('这组编码与版本已接收 RVT，请在对应记录补交 IFC，或使用新的版本号。');
    }
    if (/\.ifc(?:zip)?$/i.test(file.originalname)) {
      const extension = /\.ifczip$/i.test(file.originalname) ? '.ifczip' : '.ifc';
      const sourceName = fileName(file, extension);
      const existing = await this.database.modelVersion.findUnique({
        where: { areaId_modelCode_version: { areaId, modelCode, version } }, select: { id: true },
      });
      if (existing) {
        throw new ConflictException('该区域已有相同模型编码和版本。');
      }
      const parsed = await readIfc(extension === '.ifczip' ? unwrapIfcArchive(file.buffer) : file.buffer);
      try {
        return await withFile(file.buffer, extension, (sourceKey) =>
          withIfcPreview(parsed, (ifcPreviewKey) => this.database.modelVersion.create({
            data: { areaId, modelCode, name, version, sourceName, sourceKey, ifcPreviewKey, components: { createMany: { data: parsed.parts } } },
            select: modelView,
          })),
        );
      } catch (error) {
        writeError(error, '该区域已有相同模型编码和版本。', '区域不存在。');
      }
    }
    const sourceName = fileName(file, '.json');
    if (file.buffer.length > 128 * 1024) throw new BadRequestException('演示 JSON 文件超过 128 KB。');
    const parts = parseSample(file.buffer);
    const typeCodes = [...new Set(parts.flatMap((part) => part.typeCode ? [part.typeCode] : []))];
    const types = await this.database.componentType.findMany({ where: { code: { in: typeCodes } }, select: { id: true, code: true } });
    const typeByCode = new Map(types.map((type) => [type.code, type.id]));
    if (typeByCode.size !== typeCodes.length) {
      throw new BadRequestException('模型引用了基础数据中不存在的构件类型：' + typeCodes.filter((code) => !typeByCode.has(code)).join('、'));
    }
    const components = parts.map(({ typeCode, ...part }) => ({
      ...part, componentTypeId: typeCode ? typeByCode.get(typeCode) : undefined,
    }));
    try {
      return await withFile(file.buffer, '.json', (sourceKey) => this.database.modelVersion.create({
        data: { areaId, modelCode, name, version, sourceName, sourceKey, components: { create: components } },
        select: modelView,
      }));
    } catch (error) {
      writeError(error, '该区域已有相同模型编码和版本。', '区域或构件类型已不存在。');
    }
  }

  private async ifcVersion(projectCode: string, areaCode: string, id: string, user: User) {
    const { id: areaId } = await designArea(this.database, projectCode, areaCode);
    const published: ('PUBLISHED'|'SUPERSEDED')[] = canPage(user,'site.read',projectCode,areaCode,['construction/model']) ? ['PUBLISHED','SUPERSEDED'] : ['PUBLISHED'];
    const item = await this.database.modelVersion.findFirst({
      where: { id, areaId, ...(can(user, 'bim.read', projectCode, areaCode) ? {} : { deliverables: { some: { deliverableVersion: { status: {in:published} } } } }) },
      select: { areaId: true, ifcPreviewKey: true, sourceKey: true },
    });
    if (!item?.ifcPreviewKey) throw new NotFoundException('该模型没有 IFC 三维预览。');
    return { ...item, ifcPreviewKey: item.ifcPreviewKey };
  }

  @Get(':id/preview-components')
  async previewComponents(@Actor() user: User, @Param('projectCode') project: string, @Param('areaCode') area: string,
    @Param('id', ParseUUIDPipe) id: string) {
    if (!canPage(user,'bim.read',project,area,['bim/viewer'])) throw new ForbiddenException('当前账号不可查看未发布 BIM。');
    const item=await this.ifcVersion(project,area,id,user);
    return this.database.modelComponent.findMany({where:{modelVersionId:id,modelVersion:{areaId:item.areaId}},
      select:{id:true,code:true,name:true,modelVersionId:true,ifcType:true,componentType:{select:{name:true}}}});
  }

  @Get(':id/ifc-preview/index')
  async ifcPreviewIndex(@Actor() user: User, @Param('projectCode') projectCode: string, @Param('areaCode') areaCode: string, @Param('id', ParseUUIDPipe) id: string) {
    const item = await this.ifcVersion(projectCode, areaCode, id, user);
    return previewIndex(item.ifcPreviewKey);
  }

  @Get(':id/ifc-preview')
  async ifcPreview(
    @Actor() user: User, @Param('projectCode') projectCode: string, @Param('areaCode') areaCode: string,
    @Param('id', ParseUUIDPipe) id: string, @Query('floor') floor: string | undefined,
    @Headers('accept-encoding') encoding: string | undefined, @Res({ passthrough: true }) response: PreviewResponse,
  ) {
    if (floor !== undefined && (typeof floor !== 'string' || !/^(floor-\d+|shared|exterior)$/.test(floor))) {
      throw new BadRequestException('楼层标识无效。');
    }
    const item = await this.ifcVersion(projectCode, areaCode, id, user);
    const gzip = floor === 'exterior' && (encoding ?? '').split(',').some((entry) => {
      const [method, preference] = entry.trim().toLowerCase().split(';');
      return method === 'gzip' && (!preference || Number(preference.trim().replace(/^q=/, '')) > 0);
    });
    const asset = await previewChunk(item.ifcPreviewKey, floor, gzip);
    if (floor === 'exterior') response.vary('Accept-Encoding');
    if (gzip) response.setHeader('Content-Encoding', 'gzip');
    return asset;
  }

  @Post(':id/ifc-preview/rebuild')
  async rebuildIfcPreview(
    @Actor() user: User, @Param('projectCode') projectCode: string, @Param('areaCode') areaCode: string, @Param('id', ParseUUIDPipe) id: string,
  ) {
    const item = await this.ifcVersion(projectCode, areaCode, id, user);
    if ((await storedPreview(item.ifcPreviewKey))?.attributesKey) return previewIndex(item.ifcPreviewKey);
    if (!item.sourceKey || !/\.ifc(?:zip)?$/i.test(item.sourceKey)) throw new NotFoundException('找不到此版本的 IFC 原件。');

    const bytes = await readDesignFile(item.sourceKey);
    const parsed = await readIfc(item.sourceKey.endsWith('.ifczip') ? unwrapIfcArchive(bytes) : bytes);
    const parts = await this.database.modelComponent.findMany({ where: { modelVersionId: id }, select: { code: true } });
    const refreshedCodes = new Set(parsed.parts.map(({ code }) => code));
    if (parts.length !== refreshedCodes.size || parts.some(({ code }) => !refreshedCodes.has(code))) {
      throw new ConflictException('重新解析后的构件列表和旧版不一致。请将原件导入为新版本。');
    }
    await withIfcPreview(parsed, async (key) => {
      const updated = await this.database.modelVersion.updateMany({
        where: { id, areaId: item.areaId, ifcPreviewKey: item.ifcPreviewKey },
        data: { ifcPreviewKey: key },
      });
      if (updated.count !== 1) throw new ConflictException('此预览已刷新，请重新打开模型。');
    });
    const refreshed = await this.ifcVersion(projectCode, areaCode, id, user);
    return previewIndex(refreshed.ifcPreviewKey);
  }

  @Get(':id/source')
  async source(
    @Param('projectCode') projectCode: string,
    @Param('areaCode') areaCode: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { id: areaId } = await designArea(this.database, projectCode, areaCode);
    const version = await this.database.modelVersion.findFirst({ where: { id, areaId }, select: { sourceKey: true, sourceName: true } });
    if (!version?.sourceKey || !version.sourceName) throw new NotFoundException('该版本没有可下载的原文件。');
    return downloadFile(version.sourceKey, version.sourceName);
  }
}

@Module({ imports: [DatabaseModule], controllers: [BimController, BimWorkbenchController, RvtImportController, BimProjectController, RhinoController], providers: [RvtQueue, RhinoModels] })
export class BimModule {}

