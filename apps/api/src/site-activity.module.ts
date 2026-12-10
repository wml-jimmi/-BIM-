import { BadRequestException, Body, ConflictException, Controller, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { Prisma } from '@prisma/client';
const activityEvidence = (value: Prisma.JsonValue | null) => value === null ? Prisma.DbNull : value as Prisma.InputJsonValue;
import { Actor, canPage, log, requireField, requirePage, type User } from './access';
import { approvalPage } from './role-policy';
import { approvalView, caseSelect, decideCase, directDecision, lockArea, startCase } from './approvals';
import { designArea, optionalDesignText } from './design-scope';
import { Database, DatabaseModule } from './database.module';
import { fields, validName } from './record-input';
import type { DesignUpload } from './design-files';
import { SiteEvidenceUpload, siteForm, withSiteEvidence, type Evidence } from './site-evidence';

type Scope = Awaited<ReturnType<typeof designArea>> & { project: string; area: string };
type Kind = 'PROGRESS' | 'RECTIFY' | 'CLASH' | 'SIMULATION' | 'DAILY';
export async function addActivity(tx: Prisma.TransactionClient, scope: Scope, user: User, releaseId: string, kind: Kind,
  title: string, data: Prisma.InputJsonObject, source: string, issueId?: string, evidence: Evidence[] = []) {
  const saved = issueId
    ? await tx.siteActivity.upsert({ where: { issueId }, create: { releaseId, kind, title, data, source, evidence, issueId }, update: { data, evidence, status: 'PENDING' } })
    : await tx.siteActivity.create({ data: { releaseId, kind, title, data, evidence, source } });
  const approval=await startCase(tx, scope, kind, saved.id, title, user, data);
  await log(tx, user, '送审施工记录', saved.id, kind);
  return {...saved,approval:approvalView(approval,user,scope.project,scope.area)};
}

export async function checkRevision(tx: Prisma.TransactionClient, issue: { revisionTaskId: string | null; deliverableVersionId: string }) {
  if (!issue.revisionTaskId) return;
  if (!await tx.deliverableVersion.findFirst({
    where: { taskId: issue.revisionTaskId, status: 'PUBLISHED', id: { not: issue.deliverableVersionId } }, select: { id: true },
  })) throw new ConflictException('关联的设计修订尚未发布。');
}

@Controller('site-activity/:project/areas/:area')
class SiteActivityController {
  constructor(private readonly db: Database) {}

  @Get()
  async records(@Actor() user: User, @Param('project') project: string, @Param('area') area: string) {
    const { id: areaId } = await designArea(this.db, project, area);
    const release = { id:true,serialNo:true,code:true,title:true,version:true,status:true,drawingName:true,
      models:{select:{modelVersion:{select:{id:true,modelCode:true,name:true,version:true}}}} } as const;
    const [records, releases, approvals] = await Promise.all([
      this.db.siteActivity.findMany({ where: { release: { areaId } }, include: { release: { select: release } }, orderBy: { createdAt: 'desc' } }),
      this.db.deliverableVersion.findMany({ where: { areaId, status: 'PUBLISHED' }, select: release, orderBy: [{ code: 'asc' }, { version: 'desc' }] }),
      this.db.approvalCase.findMany({ where: { areaId, kind: { in: ['PROGRESS','RECTIFY','CLASH','SIMULATION','DAILY'] } }, orderBy: { round: 'desc' }, select: caseSelect }),
    ]);
    const sees = (kind: string) => canPage(user,'site.read',project,area,approvalPage(kind));
    return { records: records.filter(({kind}) => sees(kind)).map((row) => row.kind === 'CLASH' ? { ...row, issueId: fields(row.data).generatedIssueId ?? null } : row), releases, approvals: approvals.filter(({kind})=>sees(kind)).map((entry) => approvalView(entry, user, project, area)) };
  }

  @Post('releases/:id')
  @UseInterceptors(SiteEvidenceUpload)
  async submit(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) releaseId: string, @Body() value: unknown, @UploadedFiles() attachments?: DesignUpload[]) {
    const body = siteForm(value);
    if (attachments?.length) requireField(user,'site.evidence',project,area,attachments);
    if (body.kind === 'DAILY') return this.daily(user,project,area,releaseId,body,attachments);
    if (body.kind !== 'CLASH' && body.kind !== 'SIMULATION') throw new BadRequestException('请选择检测结果或施工模拟。');
    const kind = body.kind;
    requirePage(user,'site.write',project,area,[kind === 'CLASH' ? 'construction/clash' : 'construction/simulation']);
    const title = validName(body.title, '记录名称');
    const scope = { ...await designArea(this.db, project, area), project, area };
    const detail = optionalDesignText(body.detail, '说明', 1000);
    requireField(user,'site.reportDetail',project,area,detail);
    const source = kind === 'CLASH' ? validName(body.source, '检测来源') : '人工编制';
    const input = body.steps;
    if (kind === 'SIMULATION' && (!Array.isArray(input) || input.length < 1 || input.length > 50)) {
      throw new BadRequestException('施工模拟需包含 1–50 个工序。');
    }
    if (kind === 'CLASH' && !detail) throw new BadRequestException('请填写检测位置与结果。');
    const steps = Array.isArray(input) && kind === 'SIMULATION' ? input.map((raw) => {
      const row = fields(raw);
      const name = validName(row.name, '工序名称');
      const day = row.day;
      if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 3650) throw new BadRequestException('工序日序需为 1–3650 的整数。');
      return { name, day };
    }).sort((a, b) => a.day - b.day) : [];
    const componentCode = optionalDesignText(body.componentCode, '构件编码', 80);
    return withSiteEvidence(attachments,evidence=>this.db.$transaction(async (tx) => {
      await lockArea(tx, scope.id);
      const release = await tx.deliverableVersion.findFirst({ where: { id: releaseId, areaId: scope.id, status: 'PUBLISHED' }, select: { id: true } });
      if (!release) throw new NotFoundException('请选择当前发布版。');
      const matches = componentCode ? await tx.modelComponent.findMany({ where: { code: componentCode, modelVersion: { deliverables: { some: { deliverableVersionId: releaseId } } } }, select: { id: true }, take: 2 }) : [];
      if (componentCode && matches.length !== 1) throw new BadRequestException('该成果中的构件编码未匹配或重复，请核对。');
      return addActivity(tx, scope, user, releaseId, kind, title, { detail, steps, componentCode, componentId: matches[0]?.id ?? null }, source, undefined, evidence);
    }));
  }

  private async daily(user: User, project: string, area: string, releaseId: string, body: Record<string,unknown>, attachments?: DesignUpload[]) {
    requirePage(user,'site.write',project,area,['construction/daily']);
    const date = body.date;
    if (typeof date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('请填写日报日期。');
    const parsed = new Date(date+'T00:00:00Z');
    if(Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10)!==date) throw new BadRequestException('日报日期无效。');
    const completed = optionalDesignText(body.completed,'当日完成内容',1200);
    const factors = optionalDesignText(body.factors,'影响因素',800);
    if (!completed) throw new BadRequestException('请填写当日完成内容。');
    const scope = {...await designArea(this.db,project,area),project,area};
    return withSiteEvidence(attachments,evidence=>this.db.$transaction(async tx=>{
      await lockArea(tx,scope.id);
      const release = await tx.deliverableVersion.findFirst({where:{id:releaseId,areaId:scope.id,status:'PUBLISHED'},select:{id:true}});
      if (!release) throw new NotFoundException('请选择当前发布版。');
      return addActivity(tx,scope,user,releaseId,'DAILY',date+' 施工日报',{date,completed,factors},'现场登记',undefined,evidence);
    }));
  }

  @Post(':id/decision')
  async decide(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const scope = { ...await designArea(this.db, project, area), project, area };
    return this.db.$transaction(async (tx) => {
      await lockArea(tx, scope.id);
      const activity = await tx.siteActivity.findFirst({ where: { id, release: { areaId: scope.id } }, include: { issue: true } });
      if (!activity) throw new NotFoundException('找不到施工记录。');
      const result = await decideCase(tx, scope, activity.kind as Kind, id, user, value);
      if (result.status === 'PENDING') return directDecision(result) ?? result;
      const data = fields((await tx.siteActivity.findUniqueOrThrow({where:{id},select:{data:true}})).data);
      if (activity.kind === 'PROGRESS' && result.status === 'APPROVED') {
        const [version] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM "DeliverableVersion" WHERE id=${activity.releaseId}::uuid FOR SHARE`;
        if (version?.status !== 'PUBLISHED') {
          throw new ConflictException('成果已被新版替换，请按当前版本重提进度或退回本单。');
        }
        if (activity.workPackageId) {
          await tx.siteActivity.update({where:{id},data:{workApprovedAt:new Date()}});
        } else {
          const progress = { percent: Number(data.percent), note: data.note as string | null };
          await tx.siteProgress.upsert({ where: { deliverableVersionId: activity.releaseId }, create: { deliverableVersionId: activity.releaseId, ...progress }, update: progress });
          await tx.siteProgressEvent.create({ data: { deliverableVersionId: activity.releaseId, ...progress } });
        }
      }
      if (activity.kind === 'RECTIFY' && activity.issue) {
        if (result.status === 'APPROVED') await checkRevision(tx, activity.issue);
        await tx.siteIssue.update({ where: { id: activity.issue.id }, data: { status: result.status === 'APPROVED' ? 'RESOLVED' : 'IN_PROGRESS', ...(result.status==='APPROVED' ? {resolution:String(data.resolution ?? '')} : {}) } });
      }
      await tx.siteActivity.update({ where: { id }, data: { status: result.status } });
      return directDecision(result) ?? result;
    });
  }

  @Post(':id/issue')
  async convert(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const scope = { ...await designArea(this.db, project, area), project, area };
    return this.db.$transaction(async (tx) => {
      await lockArea(tx, scope.id);
      const record = await tx.siteActivity.findFirst({ where: { id, kind: 'CLASH', status: 'APPROVED', release: { areaId: scope.id, status: 'PUBLISHED' } } });
      if (!record) throw new NotFoundException('请选择当前发布版中已通过的检测记录。');
      const data = fields(record.data);
      if (typeof data.generatedIssueId === 'string') return { id: data.generatedIssueId };
      const issue = await tx.siteIssue.create({ data: { title: record.title, description: data.detail as string,
        deliverableVersionId: record.releaseId, componentId: data.componentId as string | null, evidence:activityEvidence(record.evidence), source: 'PC', submittedBy: user.id, sender: user.name } });
      await tx.siteActivity.update({ where: { id }, data: { data: { ...(record.data as Prisma.JsonObject), generatedIssueId: issue.id } } });
      await log(tx, user, '检测结果转现场问题', issue.id, id);
      return { id: issue.id };
    });
  }
}
@Module({ imports: [DatabaseModule], controllers: [SiteActivityController] })
export class SiteActivityModule {}
