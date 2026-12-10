import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import { Actor, can, canField, canPage, log, requireField, requirePage, type User } from './access';
import { activeApprovalSteps, approvalView, caseSelect, currentApprovalCandidates, decideCase, directDecision, lockArea, savedApprovalPlan, scopedApprovers, startCase, type Scope } from './approvals';
import { Database, DatabaseModule } from './database.module';
import { assignmentPending, canSubmitTask, createDesignAssignment, designAssignees, requireDesignAssignee } from './design-assignment';
import { designArea, optionalDesignText } from './design-scope';
import { downloadFile, fileName, type DesignUpload, withFile } from './design-files';
import { designTakeoffCoverage } from './design-takeoff';
import { fields, validName, writeError } from './record-input';
import { evidenceOf, withSiteEvidence } from './site-evidence';

const attachmentLimits = { files:5, fileSize:8*1024*1024, fieldSize:64*1024, fields:9 };
const designAttachments = FilesInterceptor('attachments',5,{limits:attachmentLimits});
const submissionFiles = FileFieldsInterceptor([{name:'file',maxCount:1},{name:'attachments',maxCount:5}],
  {limits:{...attachmentLimits,files:6}});
const modelNames = { select:{modelVersion:{select:{id:true,modelCode:true,name:true,version:true}}} } as const;
const priorView = { id:true,serialNo:true,title:true,version:true,models:modelNames } satisfies Prisma.DeliverableVersionSelect;
const comparisonView={...priorView,drawingName:true,bimTakeoff:true,_count:{select:{models:true}}} satisfies Prisma.DeliverableVersionSelect;
const requestView = {
  id:true,serialNo:true,submissionId:true,title:true,note:true,attachments:true,status:true,createdAt:true,approvedAt:true,
  priorRelease:{select:comparisonView},
} satisfies Prisma.ReleaseRequestSelect;
const submissionView = {
  id:true,serialNo:true,version:true,title:true,status:true,drawingName:true,attachments:true,submittedAt:true,submittedBy:{select:{name:true}},
  models:modelNames,bimTakeoff:true,_count:{select:{models:true}},
  releaseRequests:{select:requestView,orderBy:{createdAt:'desc'}},
  events:{select:{id:true,action:true,note:true,createdAt:true},orderBy:[{createdAt:'asc'},{id:'asc'}]},
} satisfies Prisma.DeliverableVersionSelect;
const taskView = {
  id:true,serialNo:true,code:true,title:true,assignee:true,assigneeId:true,assignedAt:true,assignedBy:{select:{name:true}},
  scope:true,requirements:true,deliverableRequirements:true,dueDate:true,attachments:true,baseReleaseId:true,
  revisionIssues:{select:{id:true,serialNo:true,title:true}},
  submissions:{orderBy:{version:'desc'},select:submissionView},
} satisfies Prisma.DesignTaskSelect;

type Publication = Prisma.ReleaseRequestGetPayload<{select:typeof requestView}>;
type Submission = Prisma.DeliverableVersionGetPayload<{select:typeof submissionView}>;
type DesignTask = Prisma.DesignTaskGetPayload<{select:typeof taskView}>;

function publicationSummary({priorRelease,...row}:Publication, showDrawing=true) {
  if (!priorRelease) return {...row,attachments:evidenceOf(row.attachments),priorRelease:null};
  const {bimTakeoff,_count,...prior}=priorRelease;
  return {...row,attachments:evidenceOf(row.attachments),priorRelease:{
    ...prior,drawingName:showDrawing?prior.drawingName:null,bimCoverage:designTakeoffCoverage({bimTakeoff,_count}),
  }};
}
function submissionSummary({bimTakeoff,_count,submittedBy,...row}:Submission) {
  const coverage=designTakeoffCoverage({bimTakeoff,_count});
  return {...row,attachments:evidenceOf(row.attachments),submittedByName:submittedBy?.name,bimCoverage:coverage};
}
function selectedModels(value: unknown) {
  let decoded: unknown;
  try { decoded = typeof value === 'string' ? JSON.parse(value) : value; }
  catch { throw new BadRequestException('模型选择无效，请刷新后重新选择。'); }
  if (!Array.isArray(decoded) || !decoded.length || decoded.length > 100
    || decoded.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
    throw new BadRequestException('请至少选择一项有效的模型版本。');
  }
  return [...new Set<string>(decoded.map((id: string) => id.toLowerCase()))];
}
async function lockTask(tx: Prisma.TransactionClient, taskId: string, areaId: string) {
  const [task] = await tx.$queryRaw<{code:string;assigneeId:string|null;baseReleaseId:string|null}[]>`
    SELECT code, "assigneeId", "baseReleaseId" FROM "DesignTask" WHERE id=${taskId}::uuid AND "areaId"=${areaId}::uuid FOR UPDATE
  `;
  if (!task) throw new NotFoundException('该区域中找不到此设计任务。');
  return task;
}
async function frozenModels(tx: Prisma.TransactionClient, id: string) {
  const models = await tx.$queryRaw<{id:string;modelCode:string;name:string;version:number;ifcTakeoff:Prisma.JsonValue}[]>`
    SELECT m.id, m."modelCode", m.name, m.version, m."ifcTakeoff"
    FROM "ModelVersion" m JOIN "DeliverableModel" link ON link."modelVersionId"=m.id
    WHERE link."deliverableVersionId"=${id}::uuid ORDER BY m.id FOR SHARE OF m
  `;
  return models.flatMap(({ifcTakeoff,...model}) => ifcTakeoff === null ? [] : [{...model,estimate:ifcTakeoff}]);
}
async function currentRelease(tx: Prisma.TransactionClient, taskId: string, areaId: string, baseReleaseId:string|null) {
  const current = await tx.deliverableVersion.findFirst({where:{areaId,taskId,status:'PUBLISHED'},select:priorView,orderBy:{version:'desc'}});
  if (current || !baseReleaseId) return current;
  const baseline = await tx.deliverableVersion.findFirst({where:{id:baseReleaseId,areaId,status:'PUBLISHED'},select:priorView});
  if (!baseline) throw new ConflictException('此任务的原发布版已发生变化，请按当前生效版核对修订依据。');
  return baseline;
}
function attachment(value: unknown, key: string) {
  const entry = evidenceOf(value).find(file => file.key === key);
  if (!entry) throw new NotFoundException('此单据没有该附件。');
  return downloadFile(entry.key,entry.name);
}
function canRequestPublication(user:User,scope:Scope,assigneeId:string|null) {
  return canPage(user,'design.publish',scope.project,scope.area,['workflow/release'],true)
    || user.id === assigneeId && canPage(user,'design.write',scope.project,scope.area,['workflow/submission'],true);
}

@Controller('design/:projectCode/areas/:areaCode')
class WorkflowController {
  constructor(private readonly database: Database) {}

  private async scope(project:string,area:string):Promise<Scope> {
    return {...await designArea(this.database,project,area),project,area};
  }
  private async taskRows(tx:Prisma.TransactionClient, user:User, scope:Scope, tasks:DesignTask[]) {
    const ids = tasks.flatMap(task=>task.submissions.flatMap(version=>[version.id,...version.releaseRequests.map(row=>row.id)]));
    const records = await tx.approvalCase.findMany({where:{areaId:scope.id,kind:{in:['DESIGN','PUBLISH']},subjectId:{in:ids}},
      select:caseSelect,orderBy:{round:'asc'}});
    const candidateRoster=async (kind:string)=>{
      const nodes=records.filter(row=>row.kind===kind).flatMap(activeApprovalSteps);
      return scopedApprovers(tx,scope.projectId,scope.id,kind,nodes);
    };
    const [design,publish]=await Promise.all([candidateRoster('DESIGN'),candidateRoster('PUBLISH')]);
    const cases = new Map(records.map(row=>[row.subjectId,{
      ...approvalView(row,user,scope.project,scope.area),currentApprovers:currentApprovalCandidates(row,row.kind==='DESIGN'?design:publish),
    }]));
    const sees = (pages:string[]) => canPage(user,'design.read',scope.project,scope.area,pages);
    const common = sees(['workflow/records','workflow/history','workflow/submission']);
    const progress = sees(['workflow/progress','workflow/tasks']);
    const review = sees(['workflow/reviews']);
    const release = sees(['workflow/release']);
    const seeDrawing = canField(user,'design.drawing',scope.project,scope.area);
    const seeAssignee=canField(user,'design.assignee',scope.project,scope.area);
    const seesVersion = (row:Submission) => common || progress || (review && ['IN_REVIEW','APPROVED','REJECTED','DENIED'].includes(row.status))
      || (release && ['APPROVED','PUBLISHED','SUPERSEDED'].includes(row.status));
    return tasks.map(task => {
      const {assignedBy,submissions,...row}=task;
      const latest = submissions[0];
      const mayRequest = canRequestPublication(user,scope,task.assigneeId);
      const own=task.assigneeId===user.id;
      return {...row,assignee:seeAssignee||own?row.assignee:null,assigneeId:seeAssignee||own?row.assigneeId:null,assignedByName:assignedBy?.name,attachments:evidenceOf(task.attachments),
        dueDate:task.dueDate?.toISOString().slice(0,10) ?? null,assignmentPending:assignmentPending(task,latest),
        canSubmit:canSubmitTask(user,task,latest),
        submissions:submissions.filter(version=>own||seesVersion(version)).map(version => {
          const result = submissionSummary(version);
          return {...result,drawingName:seeDrawing||own?result.drawingName:null,attachments:seeDrawing||own?result.attachments:[],
            approval:cases.get(version.id),canRequestRelease:mayRequest && version.id===latest?.id && version.status==='APPROVED'
              && !version.releaseRequests.some(row=>row.status==='PENDING'),
            releaseRequests:release||common ? result.releaseRequests.map(request=>({...publicationSummary(request,seeDrawing),approval:cases.get(request.id)})) : [],
          };
        }),
      };
    });
  }

  @Get('approval-readiness')
  async approvalReadiness(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,@Query('drawing') drawing?:string) {
    return savedApprovalPlan(this.database,await this.scope(project,area),'DESIGN',user,{hasDrawing:drawing==='1'});
  }

  @Get('release-readiness/:id')
  async releaseReadiness(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,@Param('id',ParseUUIDPipe) id:string) {
    const scope=await this.scope(project,area);
    const version=await this.database.deliverableVersion.findFirst({where:{id,areaId:scope.id,status:'APPROVED'},select:{drawingName:true,task:{select:{assigneeId:true}}}});
    if(!version)throw new NotFoundException('当前区域没有可申请发布的对应成果。');
    if(!canRequestPublication(user,scope,version.task?.assigneeId??null))throw new ForbiddenException('当前账号不能为该成果发起发布申请。');
    return savedApprovalPlan(this.database,scope,'PUBLISH',user,{hasDrawing:Boolean(version.drawingName)});
  }

  @Get('assignees')
  async assignees(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string) {
    requirePage(user,'design.write',project,area,['workflow/tasks']);
    requireField(user,'design.assignee',project,area,true);
    await this.scope(project,area);
    return designAssignees(this.database);
  }

  private readsTasks(user:User,scope:Scope) {
    return canPage(user,'design.read',scope.project,scope.area,['workflow/tasks','workflow/submission','workflow/reviews','workflow/progress','workflow/history','workflow/release','workflow/records']);
  }

  @Get('tasks')
  async tasks(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string) {
    const scope = await this.scope(project,area);
    const ownerFilter=this.readsTasks(user,scope)?{}:{assigneeId:user.id};
    return this.database.$transaction(async tx=>{
      const tasks=await tx.designTask.findMany({where:{areaId:scope.id,...ownerFilter},select:taskView,orderBy:{code:'asc'}});
      return this.taskRows(tx,user,scope,tasks);
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:15000});
  }

  @Get('tasks/:taskId')
  async task(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,@Param('taskId',ParseUUIDPipe) taskId:string) {
    const scope=await this.scope(project,area);
    return this.database.$transaction(async tx=>{
      const row=await tx.designTask.findFirst({where:{id:taskId,areaId:scope.id,...(this.readsTasks(user,scope)?{}:{assigneeId:user.id})},select:taskView});
      if(!row) throw new NotFoundException('该区域中找不到此设计任务。');
      return (await this.taskRows(tx,user,scope,[row]))[0];
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }

  @Post('tasks')
  @UseInterceptors(designAttachments)
  async createTask(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Body() value:unknown,@UploadedFiles() files?:DesignUpload[]) {
    const body=fields(value);
    const scope=await this.scope(project,area);
    requireField(user,'design.assignee',project,area,body.assigneeId);
    try {
      return await withSiteEvidence(files,attachments=>this.database.$transaction(async tx=>{
        const row=await createDesignAssignment(tx,scope,user,{
          code:body.code,title:body.title,scope:body.scope,requirements:body.requirements,deliverableRequirements:body.deliverableRequirements,
          dueDate:body.dueDate,assigneeId:body.assigneeId,attachments,
        });
        const task=await tx.designTask.findUniqueOrThrow({where:{id:row.id},select:taskView});
        return (await this.taskRows(tx,user,scope,[task]))[0];
      }));
    } catch(error) { writeError(error,'该区域已有相同任务编码。','任务所在区域或人员不存在。'); }
  }

  @Patch('tasks/:taskId/assignment')
  async assignTask(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Param('taskId',ParseUUIDPipe) taskId:string,@Body() value:unknown) {
    const body=fields(value);
    const scope=await this.scope(project,area);
    requireField(user,'design.assignee',project,area,body.assigneeId);
    return this.database.$transaction(async tx=>{
      await lockTask(tx,taskId,scope.id);
      const assignee=await requireDesignAssignee(tx,body.assigneeId);
      const row=await tx.designTask.update({where:{id:taskId},select:taskView,data:{
        assignee:assignee.name,assigneeId:assignee.id,assignedById:user.id,assignedAt:new Date(),
      }});
      await log(tx,user,'重新下发设计任务',taskId,assignee.username);
      return (await this.taskRows(tx,user,scope,[row]))[0];
    });
  }

  @Get('tasks/:taskId/attachments/:key')
  async taskAttachment(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Param('taskId',ParseUUIDPipe) taskId:string,@Param('key') key:string) {
    const scope=await this.scope(project,area);
    const row=await this.database.designTask.findFirst({where:{id:taskId,areaId:scope.id,...(this.readsTasks(user,scope)?{}:{assigneeId:user.id})},select:{attachments:true}});
    return attachment(row?.attachments,key);
  }

  @Post('tasks/:taskId/submissions')
  @UseInterceptors(submissionFiles)
  async submit(
    @Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,@Param('taskId',ParseUUIDPipe) taskId:string,
    @Body() value:unknown,@UploadedFiles() uploads?:{file?:DesignUpload[];attachments?:DesignUpload[]},
  ) {
    const body=fields(value);
    const title=validName(body.title,'成果名称');
    const note=optionalDesignText(body.note,'提交说明',500);
    const modelIds=selectedModels(body.modelIds);
    const scope=await this.scope(project,area);
    const drawing=uploads?.file?.[0];
    const attachments=uploads?.attachments;
    if (canPage(user,'design.write',project,area,['workflow/submission'],true)) {
      requireField(user,'design.drawing',project,area,drawing || (attachments?.length ? attachments : undefined));
    }
    if (drawing && (drawing.buffer.length > 5*1024*1024 || drawing.buffer.toString('ascii',0,5) !== '%PDF-')) {
      throw new BadRequestException('图纸附件必须是 5 MB 以内的有效 PDF。');
    }
    const drawingName=drawing?fileName(drawing,'.pdf'):null;
    const create=(drawingKey:string|null)=>withSiteEvidence(attachments,files=>this.database.$transaction(async tx=>{
      const task=await lockTask(tx,taskId,scope.id);
      if (!task.assigneeId) throw new ConflictException('请先为这个设计任务下发负责人。');
      if (task.assigneeId !== user.id) throw new ForbiddenException('此任务由当前指派的设计人员提交。');
      const latest=await tx.deliverableVersion.findFirst({where:{taskId},orderBy:{version:'desc'},select:{version:true,status:true,submittedAt:true}});
      if (!canSubmitTask(user,task,latest ?? undefined)) {
        throw new ConflictException('当前版本正在审核或等待发布，请处理后提交新版。');
      }
      const models=await tx.modelVersion.findMany({where:{id:{in:modelIds},areaId:scope.id},select:{id:true,modelCode:true,name:true,version:true,ifcTakeoff:true}});
      if(models.length!==modelIds.length) throw new BadRequestException('送审模型必须属于当前项目的当前区域。');
      if(new Set(models.map(model=>model.modelCode)).size!==models.length) throw new BadRequestException('每个模型编码只可选择一个版本。');
      const version=await tx.deliverableVersion.create({data:{
        areaId:scope.id,taskId,code:task.code,title,version:(latest?.version??0)+1,status:'IN_REVIEW',
        drawingName,drawingKey,submittedAt:new Date(),submittedById:user.id,attachments:files,
        bimTakeoff:models.flatMap(({ifcTakeoff,...model})=>ifcTakeoff==null?[]:[{...model,estimate:ifcTakeoff}]),
        events:{create:{action:'SUBMITTED',note}},
      },select:{id:true}});
      await tx.deliverableModel.createMany({data:modelIds.map(modelVersionId=>({areaId:scope.id,modelVersionId,deliverableVersionId:version.id}))});
      const approval=await startCase(tx,scope,'DESIGN',version.id,title,user,undefined,{hasDrawing:Boolean(drawingName)});
      await log(tx,user,'成果送审',version.id);
      return {...submissionSummary(await tx.deliverableVersion.findUniqueOrThrow({where:{id:version.id},select:submissionView})),
        approval:approvalView(approval,user,project,area)};
    }));
    return drawing ? withFile(drawing.buffer,'.pdf',create) : create(null);
  }

  @Post('tasks/:taskId/submissions/:id/decision')
  async decide(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Param('taskId',ParseUUIDPipe) taskId:string,@Param('id',ParseUUIDPipe) id:string,@Body() value:unknown) {
    const body=fields(value);
    if(body.action==='PUBLISHED') throw new BadRequestException('请从成果发布与归档发起发布申请，审批通过后系统自动归档。');
    const scope=await this.scope(project,area);
    return this.database.$transaction(async tx=>{
      await lockTask(tx,taskId,scope.id);
      const current=await tx.deliverableVersion.findFirst({where:{id,taskId,areaId:scope.id},select:{status:true}});
      if(!current) throw new NotFoundException('该任务中找不到此成果版本。');
      if(current.status!=='IN_REVIEW') throw new ConflictException('成果已处理或状态不允许此操作，请刷新查看。');
      const approval=await decideCase(tx,scope,'DESIGN',id,user,value);
      if(approval.status==='PENDING') return directDecision(approval) ?? {
        ...submissionSummary(await tx.deliverableVersion.findUniqueOrThrow({where:{id},select:submissionView})),approval,
      };
      const status=approval.status==='APPROVED'?'APPROVED':approval.status==='DENIED'?'DENIED':'REJECTED';
      const note=optionalDesignText(body.note,'审批意见',800);
      const updated=await tx.deliverableVersion.update({where:{id},data:{status,events:{create:{action:status,note}}},select:submissionView});
      return directDecision(approval) ?? {...submissionSummary(updated),approval};
    });
  }

  @Get('tasks/:taskId/submissions/:id/release-requests')
  async releaseRequests(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Param('taskId',ParseUUIDPipe) taskId:string,@Param('id',ParseUUIDPipe) id:string) {
    const scope=await this.scope(project,area);
    const row=await this.database.designTask.findFirst({where:{id:taskId,areaId:scope.id},select:taskView});
    if (!row) throw new NotFoundException('该区域中找不到此设计任务。');
    const [task]=await this.taskRows(this.database,user,scope,[row]);
    const target=task.submissions.find(version=>version.id===id);
    if (!target) throw new NotFoundException('该任务中找不到此成果版本。');
    return target.releaseRequests;
  }

  @Post('tasks/:taskId/submissions/:id/release-requests')
  @UseInterceptors(designAttachments)
  async requestRelease(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Param('taskId',ParseUUIDPipe) taskId:string,@Param('id',ParseUUIDPipe) id:string,@Body() value:unknown,@UploadedFiles() files?:DesignUpload[]) {
    const body=fields(value);
    const title=validName(body.title,'发布申请名称');
    const note=optionalDesignText(body.note,'发布说明',800);
    const scope=await this.scope(project,area);
    return withSiteEvidence(files,attachments=>this.database.$transaction(async tx=>{
      await lockArea(tx,scope.id);
      const task=await lockTask(tx,taskId,scope.id);
      if(!canRequestPublication(user,scope,task.assigneeId)) throw new ForbiddenException('当前账号不能为该任务发起发布申请。');
      const target=await tx.deliverableVersion.findFirst({where:{taskId,areaId:scope.id},orderBy:{version:'desc'},select:{id:true,status:true,bimTakeoff:true,drawingName:true}});
      if(target?.id!==id || target.status!=='APPROVED') throw new ConflictException('只有设计审核通过的最新成果可以申请发布。');
      const prior=await currentRelease(tx,taskId,scope.id,task.baseReleaseId);
      if(await tx.releaseRequest.findFirst({where:{submissionId:id,status:'PENDING'},select:{id:true}})) throw new ConflictException('此成果已有在审的发布申请。');
      if(target.bimTakeoff==null) {
        await tx.deliverableVersion.update({where:{id},data:{bimTakeoff:await frozenModels(tx,id)}});
      }
      const request=await tx.releaseRequest.create({data:{areaId:scope.id,submissionId:id,priorReleaseId:prior?.id,title,note,attachments},select:requestView});
      const approval=await startCase(tx,scope,'PUBLISH',request.id,title,user,undefined,{hasDrawing:Boolean(target.drawingName)});
      await log(tx,user,'申请发布成果',request.id,id);
      return {...publicationSummary(request,canField(user,'design.drawing',project,area)),approval:approvalView(approval,user,project,area)};
    }));
  }

  @Post('release-requests/:requestId/decision')
  async decideRelease(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Param('requestId',ParseUUIDPipe) requestId:string,@Body() value:unknown) {
    const scope=await this.scope(project,area);
    return this.database.$transaction(async tx=>{
      await lockArea(tx,scope.id);
      const request=await tx.releaseRequest.findFirst({where:{id:requestId,areaId:scope.id},select:{
        status:true,submissionId:true,priorReleaseId:true,submission:{select:{taskId:true,status:true}},
      }});
      if(!request?.submission.taskId) throw new NotFoundException('找不到发布申请。');
      if(request.status!=='PENDING' || request.submission.status!=='APPROVED') throw new ConflictException('发布申请已有处理结果，请刷新查看。');
      const taskId=request.submission.taskId;
      const task=await lockTask(tx,taskId,scope.id);
      const approval=await decideCase(tx,scope,'PUBLISH',requestId,user,value);
      if(approval.status==='PENDING') return directDecision(approval) ?? {...publicationSummary(await tx.releaseRequest.findUniqueOrThrow({where:{id:requestId},select:requestView}),canField(user,'design.drawing',project,area)),approval};
      const published=approval.status==='APPROVED';
      if(published) {
        const prior=await currentRelease(tx,taskId,scope.id,task.baseReleaseId);
        if((prior?.id??null)!==request.priorReleaseId) throw new ConflictException('当前生效版本已变化，请核对后重新发起发布申请。');
        if(prior) await tx.deliverableVersion.update({where:{id:prior.id},data:{status:'SUPERSEDED'}});
        await tx.deliverableVersion.update({where:{id:request.submissionId},data:{status:'PUBLISHED',
          events:{create:{action:'PUBLISHED',note:optionalDesignText(fields(value).note,'审批意见',800)}}}});
        await log(tx,user,'发布成果',request.submissionId,requestId);
      }
      const result=await tx.releaseRequest.update({where:{id:requestId},data:{status:approval.status,approvedAt:published?new Date():null},select:requestView});
      return directDecision(approval) ?? {...publicationSummary(result,canField(user,'design.drawing',project,area)),approval};
    });
  }

  @Get('release-requests/:requestId/attachments/:key')
  async releaseAttachment(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Param('requestId',ParseUUIDPipe) requestId:string,@Param('key') key:string) {
    const scope=await this.scope(project,area);
    requirePage(user,'design.read',project,area,['workflow/release','workflow/submission','workflow/history'],false);
    const row=await this.database.releaseRequest.findFirst({where:{id:requestId,areaId:scope.id},select:{attachments:true}});
    return attachment(row?.attachments,key);
  }

  @Get('submissions/:id/bim-takeoff')
  async takeoffSnapshot(@Param('projectCode') project:string,@Param('areaCode') area:string,@Param('id',ParseUUIDPipe) id:string) {
    const scope=await this.scope(project,area);
    const row=await this.database.deliverableVersion.findFirst({where:{id,areaId:scope.id,status:{in:['PUBLISHED','SUPERSEDED']}},select:{bimTakeoff:true}});
    if(!row) throw new NotFoundException('当前区域没有该发布成果。');
    return row.bimTakeoff??[];
  }

  @Get('submissions/:id/attachments/:key')
  async submissionAttachment(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,
    @Param('id',ParseUUIDPipe) id:string,@Param('key') key:string) {
    const scope=await this.scope(project,area);
    if(!canField(user,'design.drawing',project,area)) throw new NotFoundException('当前账号无法查看成果附件。');
    const row=await this.database.deliverableVersion.findFirst({where:{id,areaId:scope.id,
      ...(can(user,'design.read',project,area)?{}:{status:{in:['PUBLISHED','SUPERSEDED']}})},select:{attachments:true}});
    return attachment(row?.attachments,key);
  }

  @Get('submissions/:id/drawing')
  async drawing(@Actor() user:User,@Param('projectCode') project:string,@Param('areaCode') area:string,@Param('id',ParseUUIDPipe) id:string) {
    const scope=await this.scope(project,area);
    if(!canField(user,'design.drawing',project,area)) throw new NotFoundException('当前账号无法查看图纸附件。');
    const row=await this.database.deliverableVersion.findFirst({where:{id,areaId:scope.id,
      ...(can(user,'design.read',project,area)?{}:{status:{in:['PUBLISHED','SUPERSEDED']}})},select:{drawingKey:true,drawingName:true}});
    if(!row?.drawingKey || !row.drawingName) throw new NotFoundException('此成果没有可下载的图纸附件。');
    return downloadFile(row.drawingKey,row.drawingName);
  }
}

@Module({imports:[DatabaseModule],controllers:[WorkflowController]})
export class WorkflowModule {}

