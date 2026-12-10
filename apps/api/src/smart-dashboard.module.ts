import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Actor, canField, canPage, log, projectCodes, requireField, requirePage, type User } from './access';
import { lockArea } from './approvals';
import { Database, DatabaseModule } from './database.module';
import { designArea, optionalDesignText } from './design-scope';
import { approvalPage } from './role-policy';
import { fields, validCode, validName } from './record-input';
import { addActivity } from './site-activity.module';
import { evidenceOf, SiteEvidenceUpload, siteForm, withSiteEvidence, type MockCapture } from './site-evidence';
import type { DesignUpload } from './design-files';
import { quantities, materialKey } from './materials.module';
import { LocalSmartDashboardSource, previewCameras, type Camera, type Coverage } from './smart-dashboard-sources';

const chinaDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
const chinaEnd = (day:string) => new Date(day+'T23:59:59.999+08:00');
const dateOnly = (date:Date) => date.toISOString().slice(0,10);
const nowDay = () => chinaDay.format(new Date());
const reportStatus = ['PENDING','APPROVED'];
const reviewKinds = ['PROGRESS','RECTIFY','DAILY','CLASH','SIMULATION'] as const;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const site = (user:User,project:string,area:string,...pages:string[]) => canPage(user,'site.read',project,area,pages.map(page=>'construction/'+page));

function dayValue(raw:unknown,label:string) {
  const value = typeof raw==='string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(raw+'T00:00:00Z') : null;
  if (!value || !Number.isFinite(value.getTime()) || dateOnly(value)!==raw) throw new BadRequestException(label+'无效。');
  return value;
}
function selectedDay(raw?:string) {
  if(!raw)return nowDay();
  return dateOnly(dayValue(raw,'统计日期'));
}
function positiveQuantity(value:unknown,label:string) {
  if ((typeof value!=='string' && typeof value!=='number') || !/^\d{1,12}(?:\.\d{1,6})?$/.test(String(value))) {
    throw new BadRequestException(label+'最多 12 位整数及 6 位小数。');
  }
  const amount=new Prisma.Decimal(String(value));
  if(amount.lte(0))throw new BadRequestException(label+'必须大于零。');
  return amount;
}
function filterField(user:User,key:string,project:string,area:string) {
  return canField(user,key,project,area);
}

@Controller('smart-dashboard')
class SmartDashboardController {
  constructor(private readonly db:Database,private readonly source:LocalSmartDashboardSource) {}

  private async directory(user:User, day:string, project?:string) {
    if (project && !user.admin && !projectCodes(user).includes(project)) throw new ForbiddenException('当前账号没有项目访问权限。');
    const projects=await this.db.project.findMany({where:{deletedAt:null,...(project?{code:project}:user.admin?{}:{code:{in:projectCodes(user)}})},
      select:{code:true,name:true,areas:{orderBy:{code:'asc'},select:{id:true,code:true,name:true,building:true,facade:true}}},orderBy:{name:'asc'}});
    const allowed=projects.map(p=>({...p,areas:p.areas.filter(a=>site(user,p.code,a.code,'model'))})).filter(p=>p.areas.length);
    if(project && !allowed.length)throw new NotFoundException('当前项目没有可查看的智慧大屏区域。');
    const areaIds=allowed.flatMap(p=>p.areas.map(a=>a.id));
    const snapshot=chinaEnd(day);
    const releases=await this.db.deliverableVersion.findMany({where:{areaId:{in:areaIds},status:'PUBLISHED'},select:{
      id:true,title:true,version:true,serialNo:true,areaId:true,bimTakeoff:true,_count:{select:{models:true}},
      models:{select:{modelVersion:{select:{id:true}}}},
    },orderBy:[{submittedAt:{sort:'desc',nulls:'last'}},{version:'desc'}]});
    const releaseIds=releases.map(row=>row.id);
    const [tasks,issues,pending,progress,orders]=await Promise.all([
      this.db.constructionTask.findMany({where:{releaseId:{in:releaseIds},createdAt:{lte:snapshot}},select:{id:true,releaseId:true,assignee:true,status:true,dueDate:true,completedAt:true,updatedAt:true}}),
      this.db.siteIssue.groupBy({by:['deliverableVersionId','status'],where:{deliverableVersionId:{in:releaseIds}},_count:{_all:true}}),
      this.db.siteActivity.groupBy({by:['releaseId','kind'],where:{releaseId:{in:releaseIds},status:'PENDING',createdAt:{lte:snapshot},kind:{in:[...reviewKinds]}},_count:{_all:true}}),
      this.db.siteProgressEvent.findMany({where:{deliverableVersionId:{in:releaseIds},createdAt:{lte:snapshot}},orderBy:[{createdAt:'desc'},{id:'asc'}],
        distinct:['deliverableVersionId'],select:{deliverableVersionId:true,percent:true,createdAt:true}}),
      this.db.stockDocument.groupBy({by:['areaId','releaseId','materialCode','specification','unit'],where:{
        areaId:{in:areaIds},OR:[{releaseId:{in:releaseIds}},{releaseId:null}],kind:'ORDER',status:'APPROVED',
      },_sum:{qty:true}}),
    ]);
    // Material counts use the same design-snapshot keys and warning conditions as the ledger.
    const design = new Map(releases.map(r=>[r.id,new Map(quantities(r).lines.map(l=>[l.key,l.designQuantity]))]));
    const warnings=new Map<string,number>();
    for(const row of orders) {
      const qty=row._sum.qty;
      if (!qty?.gt(0)) continue;
      const known=row.releaseId?design.get(row.releaseId)?.get(materialKey(row.materialCode,row.specification,row.unit)):undefined;
      if(known==null || qty.gt(known))warnings.set(row.areaId,(warnings.get(row.areaId)??0)+1);
    }
    return allowed.map(p=>{
      const list=p.areas.map(a=>{
        const inArea=releases.filter(r=>r.areaId===a.id);
        const ids=new Set(inArea.map(r=>r.id));
        const canTasks=site(user,p.code,a.code,'tasks');
        const canIssues=site(user,p.code,a.code,'issues','records');
        const visibleReviewKinds=new Set(reviewKinds.filter(kind=>canPage(user,'site.read',p.code,a.code,approvalPage(kind))));
        const canMaterials=canPage(user,'materials.read',p.code,a.code,['materials/overview']);
        const rows=canTasks?tasks.filter(t=>ids.has(t.releaseId)):[];
        const done=(t:typeof tasks[number])=>t.status==='DONE' && (t.completedAt??t.updatedAt)<=snapshot;
        return {code:a.code,name:a.name,building:a.building,facade:a.facade,
          releases:inArea.map(r=>({id:r.id,title:r.title,version:r.version,serialNo:r.serialNo,models:r.models.length,
            progress:progress.find(v=>v.deliverableVersionId===r.id)?.percent??null,
            updatedAt:progress.find(v=>v.deliverableVersionId===r.id)?.createdAt??null})),
          tasks:canTasks?rows.length:null, scheduled:canTasks?rows.filter(t=>t.dueDate).length:null,
          due:canTasks?rows.filter(t=>t.dueDate && dateOnly(t.dueDate)<=day).length:null,
          completed:canTasks?rows.filter(t=>t.dueDate && done(t)).length:null,
          overdue:canTasks?rows.filter(t=>t.dueDate && dateOnly(t.dueDate)<day && !done(t)).length:null,
          lead:rows.find(t=>!done(t))?.assignee??rows[0]?.assignee??null,
          issues:canIssues?issues.filter(i=>ids.has(i.deliverableVersionId) && i.status!=='RESOLVED').reduce((n,i)=>n+i._count._all,0):null,
          pending:visibleReviewKinds.size?pending.filter(i=>ids.has(i.releaseId) && visibleReviewKinds.has(i.kind as typeof reviewKinds[number]))
            .reduce((n,i)=>n+i._count._all,0):null,
          materialAlerts:canMaterials?(warnings.get(a.id)??0):null,
        };
      });
      const total=(key:'tasks'|'scheduled'|'due'|'completed'|'overdue'|'issues'|'pending'|'materialAlerts')=>{
        const values=list.flatMap(row=>row[key]===null?[]:[row[key]]);
        return values.length?values.reduce((n,value)=>n+value,0):null;
      };
      const latest=list.flatMap(a=>a.releases.flatMap(r=>r.updatedAt?[r.updatedAt.toISOString()]:[])).sort().at(-1)??null;
      return {code:p.code,name:p.name,areas:list,coverage:list.filter(row=>row.releases.length).length,latest,
        lead:list.find(row=>row.lead)?.lead??null,tasks:total('tasks'),scheduled:total('scheduled'),due:total('due'),completed:total('completed'),
        overdue:total('overdue'),issues:total('issues'),pending:total('pending'),materialAlerts:total('materialAlerts')};
    });
  }

  @Get('portfolio')
  async portfolio(@Actor() user:User,@Query('day') raw?:string) {
    const day=selectedDay(raw);
    const rows=await this.directory(user,day);
    return {day,rows,finance:user.admin?rows.map(row=>({project:row.code,...this.source.finance(row.code,day)})):[]};
  }

  @Get(':project')
  async project(@Actor() user:User,@Param('project') code:string,@Query('day') raw?:string) {
    const day=selectedDay(raw);
    return {day,record:(await this.directory(user,day,code))[0]};
  }

  @Get(':project/areas/:area/context')
  async context(@Actor() user:User,@Param('project') project:string,@Param('area') area:string,@Query('day') raw?:string,@Query('release') release?:string) {
    if(!site(user,project,area,'model'))throw new ForbiddenException();
    if(release && !uuidPattern.test(release))throw new BadRequestException('成果版本无效。');
    const scope=await designArea(this.db,project,area);
    const scopedArea=await this.db.area.findUniqueOrThrow({where:{id:scope.id},select:{name:true}});
    const day=selectedDay(raw);
    const [scopeAreas,cameraRows,mock]=await Promise.all([
      this.db.area.findMany({where:{projectId:scope.projectId},select:{code:true,name:true},orderBy:{code:'asc'}}),
      this.db.dashboardCamera.findMany({where:{area:{projectId:scope.projectId}},include:{area:{select:{code:true}}},orderBy:{channel:'asc'}}),
      this.source.read({project,area,day}),
    ]);
    const visible=new Set(scopeAreas.filter(a=>site(user,project,a.code,'model')).map(a=>a.code));
    const actualCameras:Camera[]=cameraRows.filter(row=>visible.has(row.area.code)).flatMap(row=>{
      const coverage=(row.coverage as unknown as Coverage[]).filter(item=>visible.has(item.area));
      return coverage.some(item=>item.area===area)?[{channel:row.area.code+'/'+row.channel,name:row.name,installation:row.installation,state:row.state,coverage,configured:true}]:[];
    });
    const work=site(user,project,area,'tasks','progress') && release ? await this.db.dashboardWorkPackage.findMany({
      where:{task:{releaseId:release,release:{areaId:scope.id,status:{in:['PUBLISHED','SUPERSEDED']}}}},orderBy:{createdAt:'asc'},
      include:{task:{select:{title:true,serialNo:true}},reports:{select:{id:true,serialNo:true,status:true,workDate:true,workQuantity:true,workApprovedAt:true,createdAt:true},orderBy:{createdAt:'asc'}}},
    }):[];
    const daily=site(user,project,area,'daily','activity') && release ? await this.db.siteActivity.findMany({
      where:{releaseId:release,release:{areaId:scope.id,status:{in:['PUBLISHED','SUPERSEDED']}},kind:'DAILY',createdAt:{lte:chinaEnd(day)}},
      select:{id:true,serialNo:true,title:true,status:true,data:true,createdAt:true},orderBy:{createdAt:'desc'},take:5,
    }):[];
    const evidence=filterField(user,'site.evidence',project,area) && site(user,project,area,'issues','records') && release ?
      await this.db.siteIssue.findMany({where:{deliverableVersionId:release,deliverable:{areaId:scope.id},evidence:{not:Prisma.DbNull}},
        select:{id:true,title:true,updatedAt:true,evidence:true},orderBy:{updatedAt:'desc'},take:12}):[];
    return {mock,inspectionDemo:this.source.inspection({project,area,day}),cameras:[...actualCameras,...previewCameras(area,scopedArea.name)],areas:scopeAreas.filter(a=>visible.has(a.code)),
      work,daily:daily.map(({data,...row})=>({...row,date:fields(data).date})),
      media:evidence.flatMap(row=>evidenceOf(row.evidence).filter(file=>/\.(png|jpe?g|webp|gif)$/i.test(file.name)).map(file=>({
        issue:row.id,title:row.title,updatedAt:row.updatedAt,name:file.name,capture:file.capture,
        url:'/api/v1/site/'+encodeURIComponent(project)+'/areas/'+encodeURIComponent(area)+'/evidence/issue/'+row.id+'/'+encodeURIComponent(file.key),
      }))).slice(0,8),
    };
  }

  @Post(':project/areas/:area/releases/:release/issues/:issue/mock-capture')
  @UseInterceptors(SiteEvidenceUpload)
  async capture(@Actor() user:User,@Param('project') project:string,@Param('area') area:string,
    @Param('release',ParseUUIDPipe) release:string,@Param('issue',ParseUUIDPipe) issueId:string,
    @Body() raw:unknown,@UploadedFiles() files?:DesignUpload[]) {
    requirePage(user,'site.write',project,area,['construction/issues']);
    requireField(user,'site.evidence',project,area,true);
    if(files?.length!==1 || !files[0].originalname.toLowerCase().endsWith('.png')) {
      throw new BadRequestException('请选择一张模拟 PNG 截图。');
    }
    const body=siteForm(raw);
    const channel=optionalDesignText(body.channel,'模拟通道',90);
    const inputTime=optionalDesignText(body.capturedAt,'回放时间',40);
    const capturedAt=inputTime?new Date(inputTime):null;
    if(!channel || !capturedAt || !Number.isFinite(capturedAt.getTime())) {
      throw new BadRequestException('模拟通道或回放时间无效。');
    }
    const {id:areaId,projectId}=await designArea(this.db,project,area);
    const preview=previewCameras(area,'').some(camera=>camera.channel===channel && camera.state==='ready');
    if(!preview) {
      const [origin,code,extra]=channel.split('/');
      const row=origin && code && !extra && site(user,project,origin,'model')?await this.db.dashboardCamera.findFirst({
        where:{area:{projectId,code:origin},channel:code,state:'ready'},select:{coverage:true},
      }):null;
      if(!row || !(row.coverage as unknown as Coverage[]).some(item=>item.area===area)) {
        throw new BadRequestException('该模拟通道未覆盖当前区域或不可用。');
      }
    }
    return withSiteEvidence(files,entries=>this.db.$transaction(async tx=>{
      await lockArea(tx,areaId);
      const issue=await tx.siteIssue.findFirst({where:{id:issueId,deliverableVersionId:release,deliverable:{areaId,status:'PUBLISHED'}},
        select:{evidence:true,status:true,component:{select:{code:true,modelVersionId:true}}}});
      if(!issue)throw new NotFoundException('现行发布版中找不到该现场问题。');
      if(issue.status!=='OPEN' && issue.status!=='IN_PROGRESS') {
        throw new ConflictException('仅可向待处理或整改中的问题补充模拟截图。');
      }
      const capture:MockCapture={source:'mock',channel,capturedAt:capturedAt.toISOString(),releaseId:release,
        ...(issue.component?{model:issue.component.modelVersionId,part:issue.component.code}:{})};
      const entry={...entries[0],capture};
      await tx.siteIssue.update({where:{id:issueId},data:{evidence:[...evidenceOf(issue.evidence),entry]}});
      await log(tx,user,'补充模拟现场截图',issueId,channel+' · '+capture.capturedAt);
      return entry;
    }));
  }

  @Put(':project/areas/:area/cameras/:channel')
  async camera(@Actor() user:User,@Param('project') project:string,@Param('area') area:string,@Param('channel') key:string,@Body() value:unknown) {
    if(!user.admin)throw new ForbiddenException('摄像头点位由平台管理员维护。');
    const scope=await designArea(this.db,project,area);
    const channel=validCode(key,'通道编号');
    if(channel.startsWith('DEMO-'))throw new BadRequestException('请使用独立于内置演示通道的编号。');
    const body=fields(value);
    const name=validName(body.name,'摄像头名称');
    const installation=validName(body.installation,'安装位置');
    const state=body.state;
    if(state!=='ready' && state!=='offline' && state!=='unbound')throw new BadRequestException('请选择演示通道状态。');
    if(!Array.isArray(body.coverage) || !body.coverage.length || body.coverage.length>30)throw new BadRequestException('请填写至少一个覆盖区域，最多 30 个。');
    const coverage:Coverage[]=[];
    for (const input of body.coverage) {
      const item=fields(input);
      const code=validCode(item.area,'覆盖区域');
      const location=await this.db.area.findUnique({where:{projectId_code:{projectId:scope.projectId,code}},select:{id:true}});
      if(!location)throw new BadRequestException('覆盖区域必须属于当前项目。');
      const floor=optionalDesignText(item.floor,'楼层标识',40);
      if(floor && !/^(floor-\d+|shared)$/.test(floor))throw new BadRequestException('楼层标识格式无效。');
      const model=optionalDesignText(item.model,'模型标识',36);
      const part=optionalDesignText(item.part,'构件编码',80);
      if (part && !model) throw new BadRequestException('精确构件覆盖需要绑定发布模型。');
      if(model) {
        if(!uuidPattern.test(model))throw new BadRequestException('模型标识无效。');
        const match=await this.db.modelVersion.findFirst({where:{id:model,areaId:location.id,
          deliverables:{some:{deliverableVersion:{status:'PUBLISHED'}}},
          ...(part?{components:{some:{code:part}}}:{})},select:{id:true}});
        if(!match)throw new BadRequestException('覆盖模型和构件需要归属该区域的有效发布成果。');
      }
      coverage.push({area:code,...(floor?{floor}:{}),...(model?{model}:{}),...(part?{part}:{})});
    }
    return this.db.$transaction(async tx=>{
      await lockArea(tx,scope.id);
      const camera=await tx.dashboardCamera.upsert({where:{areaId_channel:{areaId:scope.id,channel}},create:{areaId:scope.id,channel,name,installation,state,coverage},
        update:{name,installation,state,coverage}});
      await log(tx,user,'保存智慧大屏本地点位',camera.id,channel);
      return {saved:true,channel:area+'/'+channel};
    });
  }

  @Post(':project/areas/:area/work-plans')
  async plan(@Actor() user:User,@Param('project') project:string,@Param('area') area:string,@Body() value:unknown) {
    requirePage(user,'site.write',project,area,['construction/tasks']);
    const scope=await designArea(this.db,project,area);
    const body=fields(value);
    const taskId=body.taskId;
    if(typeof taskId!=='string' || !uuidPattern.test(taskId))throw new BadRequestException('请选择施工任务。');
    const workStep=validName(body.workStep,'工序');
    const unit=validName(body.unit,'计量单位');
    const total=positiveQuantity(body.total,'基线总量');
    if(!Array.isArray(body.plan) || !body.plan.length || body.plan.length>60)throw new BadRequestException('请登记 1 至 60 个累计计划节点。');
    let previousDay='';
    let previousQuantity=new Prisma.Decimal(0);
    const milestones=body.plan.map(value=>{
      const row=fields(value);
      const day=dateOnly(dayValue(row.day,'计划日期'));
      const cumulative=positiveQuantity(row.quantity,'累计计划量');
      if(day<=previousDay || cumulative.lte(previousQuantity) || cumulative.gt(total))throw new BadRequestException('计划日期与累计量须递增，累计计划量应在基线总量内。');
      previousDay=day;
      previousQuantity=cumulative;
      return {day,quantity:cumulative.toString()};
    });
    if (!previousQuantity.eq(total)) throw new BadRequestException('最后一个节点的累计计划量应等于基线总量。');
    return this.db.$transaction(async tx=>{
      await lockArea(tx,scope.id);
      const task=await tx.constructionTask.findFirst({where:{id:taskId,release:{areaId:scope.id,status:'PUBLISHED'}},select:{
        id:true,creatorId:true,assigneeId:true,status:true,workPackage:{select:{id:true}}}});
      if(!task)throw new NotFoundException('没有找到此区域现行发布版下的任务。');
      if(!user.admin && ![task.assigneeId,task.creatorId].includes(user.id))throw new ForbiddenException('仅发起人及负责人可以登记基线。');
      if(task.workPackage)throw new ConflictException('此任务已有基线。');
      const work=await tx.dashboardWorkPackage.create({data:{taskId,workStep,unit,total,plan:milestones}});
      await log(tx,user,'登记施工工程量基线',work.id,workStep);
      return {id:work.id};
    });
  }

  @Post(':project/areas/:area/work-plans/:id/reports')
  @UseInterceptors(SiteEvidenceUpload)
  async report(@Actor() user:User,@Param('project') project:string,@Param('area') area:string,
    @Param('id',ParseUUIDPipe) id:string,@Body() value:unknown,@UploadedFiles() attachments?:DesignUpload[]) {
    requirePage(user,'site.write',project,area,['construction/progress']);
    if(attachments?.length)requireField(user,'site.evidence',project,area,attachments);
    const scope={...await designArea(this.db,project,area),project,area};
    const body=siteForm(value);
    const workDate=dayValue(body.workDate,'施工日期');
    if(dateOnly(workDate)>nowDay())throw new BadRequestException('施工日期不能晚于今天。');
    const workQuantity=positiveQuantity(body.quantity,'本次实际完成量');
    const note=optionalDesignText(body.note,'施工说明',800);
    requireField(user,'site.progressNote',project,area,note);
    return withSiteEvidence(attachments,evidence=>this.db.$transaction(async tx=>{
      await lockArea(tx,scope.id);
      const work=await tx.dashboardWorkPackage.findFirst({where:{id,task:{release:{areaId:scope.id,status:'PUBLISHED'}}},
        select:{id:true,workStep:true,unit:true,total:true,task:{select:{title:true,releaseId:true}}}});
      if(!work)throw new NotFoundException('此区域现行发布版没有该施工工作包。');
      const aggregate=await tx.siteActivity.aggregate({where:{workPackageId:id,status:{in:reportStatus}},_sum:{workQuantity:true}});
      if(workQuantity.plus(aggregate._sum.workQuantity??0).gt(work.total))throw new ConflictException('生效与待复核的累计工程量不能超过基线总量。');
      const activity=await addActivity(tx,scope,user,work.task.releaseId,'PROGRESS',('工程量报量 · '+work.task.title).slice(0,80),
        {workStep:work.workStep,workDate:dateOnly(workDate),workQuantity:workQuantity.toString(),workUnit:work.unit,note},'MANUAL',undefined,evidence);
      await tx.siteActivity.update({where:{id:activity.id},data:{workPackageId:id,workDate,workQuantity}});
      return {id:activity.id};
    }));
  }
}

@Module({imports:[DatabaseModule],controllers:[SmartDashboardController],providers:[LocalSmartDashboardSource]})
export class SmartDashboardModule {}
