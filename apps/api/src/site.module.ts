import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Actor, canField, canPage, log, requireField, requirePage, type User } from './access';
import { lockArea } from './approvals';
import { addActivity, checkRevision } from './site-activity.module';
import { Database, DatabaseModule } from './database.module';
import { designArea, optionalDesignText } from './design-scope';
import { validName } from './record-input';
import { downloadFile, type DesignUpload } from './design-files';
import { evidenceOf, SiteEvidenceUpload, siteForm, withSiteEvidence } from './site-evidence';
import { approvalPage } from './role-policy';
import { createDesignAssignment, designAssignees } from './design-assignment';

const releaseSummary = { id: true, serialNo: true, code: true, title: true, version: true, status: true } as const;
const issueView = {
  id: true, serialNo: true, title: true, description: true, evidence:true, sender: true, source: true, status: true, resolution: true, createdAt: true, updatedAt: true,
  revisionTask: { select: { id:true,code:true,title:true,submissions:{where:{status:{in:['PUBLISHED','SUPERSEDED']}},select:releaseSummary,orderBy:{version:'desc'}} } }, activity: { select: { id: true, status:true } },
  deliverable: { select: releaseSummary },
  component: { select: { id: true, code: true, name: true, modelVersionId: true } },
} satisfies Prisma.SiteIssueSelect;
const releaseView = {
  ...releaseSummary, drawingName: true,
  siteProgress: { select: { percent: true, note: true, updatedAt: true } },
  models: { select: { modelVersion: { select: { id: true, modelCode: true, name: true, version: true } } } },
} satisfies Prisma.DeliverableVersionSelect;

function requirePageView(user: User, project: string, area: string) {
  if (!canPage(user,'site.read',project,area,['construction/model'])) throw new ForbiddenException('当前账号没有模型与进度的查看权限。');
}

function fieldsOfProgress(data: Prisma.JsonValue) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  return typeof data.percent === 'number' ? data.percent : null;
}

function uuid(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new BadRequestException('请选择有效的' + label + '。');
  }
  return value.toLowerCase();
}

async function lockRelease(tx: Prisma.TransactionClient, areaId: string, id: string) {
  const [result] = await tx.$queryRaw<{ status: string }[]>`
    SELECT "status" FROM "DeliverableVersion" WHERE "id" = ${id}::uuid AND "areaId" = ${areaId}::uuid FOR SHARE
  `;
  if (!result) throw new NotFoundException('该区域中找不到所选成果。');
  if (result.status !== 'PUBLISHED') throw new ConflictException('所选成果已变更，请刷新后选择当前发布版。');
}

@Controller('site/:projectCode/areas/:areaCode')
class SiteController {
  constructor(private readonly database: Database) {}

  @Get()
  async snapshot(@Actor() user: User, @Param('projectCode') project: string, @Param('areaCode') area: string, @Query('release') requested?: string) {
    const { id: areaId } = await designArea(this.database, project, area);
    const includeHistory = requested ? uuid(requested,'成果版本') : undefined;
    const [releases, issues, design, progressUpdates] = await Promise.all([
      this.database.deliverableVersion.findMany({
        where: { areaId, OR:[{status:'PUBLISHED'},...(includeHistory ? [{id:includeHistory,status:'SUPERSEDED' as const}]:[])] }, orderBy: [{ code: 'asc' }, { version: 'desc' }], select: releaseView,
      }),
      this.database.siteIssue.findMany({
        where: { deliverable: { areaId }, ...(canPage(user,'site.read',project,area,['construction/issues','construction/records']) ? {}
          : canPage(user,'field.read',project,area,['mobile/feedback','mobile/submit','mobile/records'])
            ? { source: 'MOBILE', submittedBy: user.id } : { id: '00000000-0000-0000-0000-000000000000' }) }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: issueView,
      }),
      this.database.deliverableVersion.groupBy({ by: ['status'], where: { areaId, status: { in: ['IN_REVIEW','APPROVED','PUBLISHED'] } }, _count: { _all: true } }),
      canPage(user,'site.read',project,area,['construction/progress','construction/activity'])
        ? this.database.siteActivity.findMany({where:{release:{areaId},kind:'PROGRESS',status:'PENDING',workPackageId:null},select:{id:true,releaseId:true,serialNo:true,data:true,createdAt:true},orderBy:{createdAt:'desc'}}) : [],
    ]);
    return { releases, issues, progressUpdates:progressUpdates.map(row=>({id:row.id,releaseId:row.releaseId,serialNo:row.serialNo,createdAt:row.createdAt,percent:(row.data as Prisma.JsonObject).percent})), design: { reviewing: design.filter(({status}) => status === 'IN_REVIEW' || status === 'APPROVED').reduce((n,row) => n + row._count._all,0), published: releases.filter(row=>row.status==='PUBLISHED').length } };
  }

  @Get('dashboard')
  async dashboard(@Actor() user: User, @Param('projectCode') project: string, @Param('areaCode') area: string, @Query('release') requested?: string) {
    requirePageView(user,project,area);
    const { id:areaId } = await designArea(this.database,project,area);
    const requestedId = requested ? uuid(requested,'成果版本') : undefined;
    const releases = await this.database.deliverableVersion.findMany({
      where:{areaId,status:{in:['PUBLISHED','SUPERSEDED']}},
      orderBy:[{submittedAt:{sort:'desc',nulls:'last'}},{version:'desc'},{id:'asc'}],
      select:{...releaseSummary,drawingName:true,
        siteProgress:{select:{percent:true,updatedAt:true}},
        models:{select:{modelVersion:{select:{id:true,modelCode:true,version:true,name:true,ifcPreviewKey:true, rvtImport:{select:{discipline:true}},_count:{select:{components:true}}}}}},
      },
    });
    const release = releases.find(item=>item.id===requestedId) ?? releases.find(item=>item.status==='PUBLISHED') ?? releases[0];
    const tasksVisible = canPage(user,'site.read',project,area,['construction/tasks']);
    const issuesVisible = canPage(user,'site.read',project,area,['construction/issues','construction/records']);
    const pendingVisible = canPage(user,'site.read',project,area,['construction/progress','construction/activity']);
    const [tasks, issues, progress, pending] = release ? await Promise.all([
      tasksVisible ? this.database.constructionTask.findMany({where:{releaseId:release.id},orderBy:[{dueDate:'asc'},{createdAt:'desc'}],select:{
        id:true,serialNo:true,title:true,assignee:true,assigneeId:true,creatorId:true,dueDate:true,createdAt:true,updatedAt:true,completedAt:true,status:true,
        components:{select:{componentId:true,component:{select:{code:true, name:true, modelVersionId:true}}}},
      }}) : null,
      issuesVisible ? this.database.siteIssue.findMany({where:{deliverableVersionId:release.id},orderBy:{updatedAt:'desc'},select:{
        id:true,serialNo:true,status:true,title:true,updatedAt:true,component:{select:{id:true,code:true,name:true,modelVersionId:true}},
      }}) : null,
      this.database.siteProgressEvent.findMany({where:{deliverableVersionId:release.id},
        orderBy:[{createdAt:'asc'},{id:'asc'}],select:{id:true,percent:true,createdAt:true}}),
      pendingVisible ? this.database.siteActivity.findMany({where:{releaseId:release.id,kind:'PROGRESS',status:'PENDING',workPackageId:null},orderBy:{createdAt:'desc'},
        select:{id:true,serialNo:true,data:true,createdAt:true}}) : [],
    ]) : [null,null,[],[]] as const;
    return {
      releases:releases.map(row=>({...row,drawingName:canField(user,'design.drawing',project,area)?row.drawingName:null,
        models:row.models.map(({modelVersion:{ifcPreviewKey,rvtImport,_count,...model}})=>({
          ...model,hasPreview:Boolean(ifcPreviewKey),discipline:rvtImport?.discipline??null,componentCount:_count.components,
        })),
      })),
      releaseId:release?.id??null, tasks, issues, progress,
      pending:pending.map(({data,...row})=>({...row,percent:fieldsOfProgress(data)})),
    };
  }

  @Get('releases/:id/components')
  async components(@Param('projectCode') project: string, @Param('areaCode') area: string, @Param('id', ParseUUIDPipe) id: string) {
    const { id: areaId } = await designArea(this.database, project, area);
    const release = await this.database.deliverableVersion.findFirst({ where: { id, areaId, status:{in:['PUBLISHED','SUPERSEDED']} }, select: { id: true } });
    if (!release) throw new NotFoundException('该区域中找不到已发布成果。');
    return this.database.modelComponent.findMany({
      where: { modelVersion: { deliverables: { some: { deliverableVersionId: id } } } },
      select: { id: true, code: true, name: true, ifcType:true, componentType:{select:{name:true}}, modelVersionId: true, modelVersion: { select: { modelCode: true, version: true } } },
      orderBy: [{ modelVersion: { modelCode: 'asc' } }, { code: 'asc' }],
    });
  }

  @Get('evidence/:collection/:id/:key')
  async evidence(@Actor() user: User, @Param('projectCode') project: string, @Param('areaCode') area: string,
    @Param('collection') collection: string, @Param('id',ParseUUIDPipe) id: string, @Param('key') key: string) {
    if (!canField(user,'site.evidence',project,area)) throw new NotFoundException('附件不可用。');
    const { id:areaId } = await designArea(this.database,project,area);
    let evidence: unknown;
    if (collection === 'issue') {
      const issue = await this.database.siteIssue.findFirst({where:{id,deliverable:{areaId}},select:{evidence:true,source:true,submittedBy:true}});
      if (issue && (canPage(user,'site.read',project,area,['construction/issues','construction/records'])
        || issue.source==='MOBILE' && issue.submittedBy===user.id && canPage(user,'field.read',project,area,['mobile/feedback','mobile/submit','mobile/records']))) {
        evidence=issue.evidence;
      }
    } else if (collection === 'activity') {
      const row=await this.database.siteActivity.findFirst({where:{id,release:{areaId}},select:{evidence:true,kind:true}});
      if (row && canPage(user,'site.read',project,area,approvalPage(row.kind))) evidence=row.evidence;
    }
    const entry=evidenceOf(evidence).find(file=>file.key===key);
    if (!entry) throw new NotFoundException('附件不存在。');
    return downloadFile(entry.key,entry.name);
  }

  @Post('issues')
  @UseInterceptors(SiteEvidenceUpload)
  async createIssue(@Actor() user: User, @Param('projectCode') project: string, @Param('areaCode') area: string, @Body() value: unknown, @UploadedFiles() attachments?: DesignUpload[]) {
    const body = siteForm(value);
    if (attachments?.length) requireField(user,'site.evidence',project,area,attachments);
    const releaseId = uuid(body.releaseId, '已发布成果');
    const componentId = body.componentId ? uuid(body.componentId, '构件') : null;
    const title = validName(body.title, '问题标题');
    const description = optionalDesignText(body.description, '问题描述', 800);
    const sender = user.name;
    if (body.source !== 'PC' && body.source !== 'MOBILE' && body.source !== 'CLASH_DEMO') {
      throw new BadRequestException('请选择有效的问题来源。');
    }
    const source = body.source;
    if (source === 'MOBILE' && !canPage(user,'site.write',project,area,['construction/issues'],true)) {
      requirePage(user,'field.write',project,area,['mobile/submit']);
    } else requirePage(user,'site.write',project,area,['construction/issues']);
    requireField(user,'site.description',project,area,description);
    if (source === 'CLASH_DEMO' && (project !== 'CW-DEMO-01' || area !== 'SOUTH-A01')) {
      throw new BadRequestException('当前区域没有模拟冲突样例。');
    }
    const { id: areaId } = await designArea(this.database, project, area);
    return withSiteEvidence(attachments,evidence=>this.database.$transaction(async (tx) => {
      await lockRelease(tx, areaId, releaseId);
      if (componentId && !(await tx.modelComponent.findFirst({
        where: { id: componentId, modelVersion: { deliverables: { some: { deliverableVersionId: releaseId } } } },
        select: { id: true },
      }))) throw new BadRequestException('该构件不属于所选成果引用的模型版本。');
      const issue = await tx.siteIssue.create({ data: { deliverableVersionId: releaseId, componentId, source, title, description, evidence, sender, submittedBy: user.id }, select: issueView });
      await log(tx, user, '登记现场问题', issue.id);
      return issue;
    }));
  }

  @Patch('issues/:id')
  @UseInterceptors(SiteEvidenceUpload)
  async handle(@Actor() user: User, @Param('projectCode') project: string, @Param('areaCode') area: string, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown, @UploadedFiles() attachments?: DesignUpload[]) {
    const body = siteForm(value);
    if (attachments?.length) requireField(user,'site.evidence',project,area,attachments);
    if (body.status !== 'IN_PROGRESS' && body.status !== 'VERIFYING') throw new BadRequestException('请选择开始处理或提交复核。');
    const status = body.status;
    const resolution = optionalDesignText(body.resolution, '处理结果', 800);
    requireField(user,'site.resolution',project,area,resolution);
    if (status === 'VERIFYING' && !resolution) throw new BadRequestException('提交复核前请填写处理结果。');
    const scope = { ...await designArea(this.database, project, area), project, area };
    return withSiteEvidence(attachments,files=>this.database.$transaction(async (tx) => {
      await lockArea(tx, scope.id);
      const existing = await tx.siteIssue.findFirst({ where: { id, deliverable: { areaId: scope.id } } });
      if (!existing) throw new NotFoundException('该区域中找不到此问题。');
      const expected = status === 'IN_PROGRESS' ? 'OPEN' : 'IN_PROGRESS';
      if (existing.status !== expected) throw new ConflictException('问题状态已变更，请刷新。');
      const evidence = [...evidenceOf(existing.evidence),...files];
      const updated = await tx.siteIssue.updateMany({ where: { id, status: expected }, data: { status, resolution, evidence } });
      if (!updated.count) throw new ConflictException('问题状态已变更，请刷新。');
      let approval;
      if (status === 'VERIFYING') {
        await checkRevision(tx, existing);
        approval=(await addActivity(tx, scope, user, existing.deliverableVersionId, 'RECTIFY', existing.title, { resolution }, '现场整改', id, files)).approval;
      } else await log(tx,user,'开始整改', id);
      return {...await tx.siteIssue.findUniqueOrThrow({ where:{id},select:issueView }),approval};
    }));
  }

  @Get('revision-assignees')
  async revisionAssignees(@Actor() user: User,@Param('projectCode') project: string,@Param('areaCode') area: string) {
    requirePage(user,'site.write',project,area,['construction/issues']);
    await designArea(this.database,project,area);
    return designAssignees(this.database);
  }

  @Post('issues/:id/revise')
  async revise(@Actor() user: User, @Param('projectCode') project: string, @Param('areaCode') area: string, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    const body = siteForm(value);
    const scope = { ...await designArea(this.database, project, area), project, area };
    return this.database.$transaction(async (tx) => {
      await lockArea(tx, scope.id);
      const issue = await tx.siteIssue.findFirst({ where: { id, deliverable: { areaId: scope.id } } });
      if (!issue) throw new NotFoundException('找不到该现场问题。');
      if (issue.revisionTaskId) return tx.designTask.findUniqueOrThrow({ where: { id: issue.revisionTaskId }, select: { id: true, code: true, title: true } });
      if (issue.status !== 'IN_PROGRESS') throw new ConflictException('请先开始处理，再发起设计修订。');
      const task = await createDesignAssignment(tx,scope,user,{title:('设计修订 · '+issue.title).slice(0,80),scope:area,
        assigneeId:body.assigneeId,requirements:body.requirements,deliverableRequirements:body.deliverableRequirements,baseReleaseId:issue.deliverableVersionId});
      await tx.siteIssue.update({ where: { id }, data: { revisionTaskId: task.id } });
      await log(tx, user, '发起设计修订', task.id, issue.id);
      return task;
    });
  }

  @Post('progress')
  @UseInterceptors(SiteEvidenceUpload)
  async progress(@Actor() user: User, @Param('projectCode') project: string, @Param('areaCode') area: string, @Body() value: unknown, @UploadedFiles() attachments?: DesignUpload[]) {
    const body = siteForm(value);
    if (attachments?.length) requireField(user,'site.evidence',project,area,attachments);
    const releaseId = uuid(body.releaseId, '已发布成果');
    requirePage(user,'site.write',project,area,[body.source === 'IMPORT' ? 'construction/sync' : 'construction/progress']);
    const percent = body.percent;
    if (typeof percent !== 'number' || !Number.isInteger(percent) || percent < 0 || percent > 100) {
      throw new BadRequestException('进度应为 0 到 100 的整数。');
    }
    const note = optionalDesignText(body.note, '施工进度说明', 400);
    requireField(user,'site.progressNote',project,area,note);
    const scope = { ...await designArea(this.database, project, area), project, area };
    return withSiteEvidence(attachments,evidence=>this.database.$transaction(async (tx) => {
      await lockArea(tx, scope.id);
      await lockRelease(tx, scope.id, releaseId);
      const release = await tx.deliverableVersion.findUniqueOrThrow({ where: { id: releaseId }, select: { title: true, version: true } });
      const source = body.source === 'IMPORT' ? '人工接收外部进度' : '现场登记';
      return addActivity(tx, scope, user, releaseId, 'PROGRESS', release.title + ' V' + release.version, { percent, note }, source, undefined, evidence);
    }));
  }
}
@Module({ imports: [DatabaseModule], controllers: [SiteController] })
export class SiteModule {}
