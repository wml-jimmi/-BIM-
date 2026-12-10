import { BadRequestException, ConflictException, Injectable, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Database } from './database.module';
import { designFilePath, withFile } from './design-files';
import { readIfc } from './ifc-reader';
import { withIfcPreview } from './ifc-preview-files';
import { apsReady, getConvertedRvt, submitRvt } from './rvt-aps';
import { convertRvtLocally, localRvtReady } from './rvt-local';
import { RvtStageError } from './rvt-limits';
import { writeError } from './record-input';

export const rvtJobView = {
  serialNo: true,
  id: true, code: true, name: true, version: true, discipline: true, phase: true, sourceName: true,
  bytes: true, status: true, message: true, modelVersionId: true, createdAt: true, updatedAt: true, conversionProvider: true,
  failureStage: true, ifcSizeBytes: true, ifcSizeIsExact: true,
} satisfies Prisma.RvtImportSelect;
export type RvtProvider = 'LOCAL' | 'APS';

@Injectable()
export class RvtQueue implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(private readonly db: Database) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 4000);
    this.timer.unref();
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  provider(approved: boolean): RvtProvider | null {
    if (approved && apsReady()) return 'APS';
    return localRvtReady() ? 'LOCAL' : null;
  }

  async schedule(id: string, provider: RvtProvider) {
    if (provider === 'LOCAL' ? !localRvtReady() : !apsReady()) {
      throw new ServiceUnavailableException('转换器未配置。原件仍保留，可稍后重试。');
    }
    const job = await this.db.rvtImport.findUniqueOrThrow({
      where: { id }, select: { updatedAt: true, apsUrn: true, conversionProvider: true, failureStage: true },
    });
    const resumeIfc = provider === 'APS' && job.conversionProvider === 'APS'
      && (job.failureStage === 'IFC_LIMIT' || job.failureStage === 'IFC_PARSE' || job.failureStage === 'MODEL_STORE');
    const updated = await this.db.rvtImport.updateMany({
      where: { id, updatedAt: job.updatedAt, modelVersionId: null, status: { in: ['RECEIVED', 'FAILED'] } },
      data: { status: 'CONVERTING', conversionProvider: provider, apsUrn: resumeIfc ? job.apsUrn : null, message: null,
        failureStage: null,
        conversionStartedAt: null, conversionNextAt: new Date(), leaseUntil: null, leaseToken: null },
    });
    if (!updated.count) throw new ConflictException('该记录已在转换或已生成模型。');
    const result = await this.db.rvtImport.findUniqueOrThrow({ where: { id }, select: rvtJobView });
    void this.tick();
    return result;
  }

  async ingest(id: string, bytes: Buffer, name: string, token?: string) {
    const parsed = await readIfc(bytes).catch((error: unknown) => {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new RvtStageError('IFC_PARSE', error instanceof BadRequestException ? error.message : 'IFC 解析未能完成。');
    });
    try {
      return await withFile(bytes, '.ifc', (sourceKey) => withIfcPreview(parsed, (ifcPreviewKey) =>
        this.db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "RvtImport" WHERE id = ${id}::uuid FOR UPDATE`;
          const job = await tx.rvtImport.findUniqueOrThrow({ where: { id } });
          if (job.modelVersionId) throw new ConflictException('该 RVT 已生成模型版本。');
          if (token ? job.status !== 'CONVERTING' || job.leaseToken !== token : job.status === 'CONVERTING') {
            throw new ConflictException('转换状态已变化，请刷新此记录。');
          }
          const model = await tx.modelVersion.create({
            data: { areaId: job.areaId, modelCode: job.code, name: job.name, version: job.version,
              sourceKey, sourceName: name, ifcPreviewKey, components: { createMany: { data: parsed.parts } } },
            select: { id: true },
          });
          return tx.rvtImport.update({
            where: { id }, data: { status: 'READY', modelVersionId: model.id, message: null,
              failureStage: null,
              leaseUntil: null, leaseToken: null, conversionNextAt: null }, select: rvtJobView,
          });
        }, { timeout: 25000 }),
      ));
    } catch (error) {
      writeError(error, '同一区域已有相同模型编码与版本。', '接收记录不存在。');
    }
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try { await this.processNext(); }
    catch { /* The persisted lease can expire after a transient database failure. */ }
    finally { this.running = false; }
  }

  private async processNext() {
    const now = new Date();
    const eligible: Prisma.RvtImportWhereInput = {
      status: 'CONVERTING', modelVersionId: null, area: { project: { deletedAt: null } },
      AND: [
        { OR: [{ conversionNextAt: null }, { conversionNextAt: { lte: now } }] },
        { OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
      ],
    };
    const item = await this.db.rvtImport.findFirst({ where: eligible, orderBy: [{ conversionNextAt: 'asc' }, { createdAt: 'asc' }] });
    if (!item) return;
    const token = randomUUID();
    const started = item.conversionStartedAt ?? now;
    const claimed = await this.db.rvtImport.updateMany({
      where: { id: item.id, ...eligible },
      data: { leaseToken: token, leaseUntil: new Date(now.getTime() + 15 * 60 * 1000), conversionStartedAt: started },
    });
    if (!claimed.count) return;
    const where = { id: item.id, leaseToken: token };
    const retry = (next: number, message: string | null, extra: Prisma.RvtImportUpdateManyMutationInput = {}) => this.db.rvtImport.updateMany({
      where, data: { conversionNextAt: new Date(Date.now() + next), leaseUntil: null, leaseToken: null, message, ...extra },
    });
    const fail = (stage: RvtStageError['stage'] | null, message: string, size?: RvtStageError['ifcSize']) => this.db.rvtImport.updateMany({
      where, data: { status: 'FAILED', failureStage: stage, message,
        ...(size ? { ifcSizeBytes: size.bytes, ifcSizeIsExact: size.exact } : {}),
        leaseUntil: null, leaseToken: null, conversionNextAt: null },
    });
    const provider = item.conversionProvider ?? (item.apsUrn ? 'APS' : null);
    let stage: RvtStageError['stage'] = provider === 'APS' ? (item.apsUrn ? 'CLOUD_CONVERSION' : 'APS_UPLOAD') : 'LOCAL_CONVERSION';
    try {
      if (!provider) { await fail(null, '之前的转换未完成，请重新提交。'); return; }
      if (Date.now() - started.getTime() > 45 * 60 * 1000) {
        await fail(stage, '转换处理超时，可以重试或补交对应 IFC。');
        return;
      }
      if (provider === 'LOCAL' && !localRvtReady() || provider === 'APS' && !apsReady()) {
        await fail(stage, '当前转换器不可用，请配置后重试，或补交对应 IFC。');
        return;
      }
      if (provider === 'APS' && !item.apsUrn) {
        const urn = await submitRvt(item.id, designFilePath(item.sourceKey), item.bytes);
        await retry(10000, null, { apsUrn: urn });
        return;
      }
      const converted = provider === 'LOCAL'
        ? await convertRvtLocally(designFilePath(item.sourceKey))
        : await getConvertedRvt(item.apsUrn!);
      if (!converted) { await retry(12000, null); return; }
      stage = 'MODEL_STORE';
      await this.ingest(item.id, converted, item.sourceName.replace(/\.rvt$/i, '.ifc'), token);
    } catch (error) {
      if (error instanceof RvtStageError) await fail(error.stage, error.message, error.ifcSize);
      else if (error instanceof BadRequestException || error instanceof ConflictException) await fail(stage, error.message);
      else if (error instanceof ServiceUnavailableException || stage === 'CLOUD_CONVERSION') {
        await retry(15000, stage === 'CLOUD_CONVERSION' ? '暂时无法读取 Autodesk 转换结果，系统会重试。' : '解析服务暂忙，系统会重试。');
      } else await fail(stage, '未能完成处理，请检查服务配置或重试。');
    }
  }
}

