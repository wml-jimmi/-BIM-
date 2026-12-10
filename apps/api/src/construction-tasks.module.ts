import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Actor, canPage, log, type User } from './access';
import { accountId } from './approval-definition';
import { lockArea } from './approvals';
import { Database, DatabaseModule } from './database.module';
import { designArea, optionalDesignText } from './design-scope';
import { fields, validName } from './record-input';
import { pageAllowed } from './role-policy';

const taskInclude = { release: { select: { id:true,serialNo:true,title:true,version:true,status:true } } } satisfies Prisma.ConstructionTaskInclude;
async function people(tx: Pick<Database, 'accessGrant'>, area: {id:string;projectId:string}) {
  const grants = await tx.accessGrant.findMany({
    where: { projectId:area.projectId, OR:[{areaId:null},{areaId:area.id}], account:{enabled:true}, role:{permissions:{has:'site.write'}} },
    select: { account:{select:{id:true,name:true,username:true}},role:{select:{permissions:true,policy:true}} },
  });
  const scoped = grants.filter(({role})=>role.permissions.includes('site.write') && pageAllowed(role,['construction/tasks'],true));
  return [...new Map(scoped.map(({account})=>[account.id,account])).values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
}
function optionalDate(raw: unknown) {
  if (raw == null || raw==='') return null;
  if(typeof raw!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new BadRequestException('计划日期无效。');
  const date = new Date(raw+'T00:00:00Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0,10)!==raw) throw new BadRequestException('计划日期无效。');
  return date;
}

@Controller('construction-tasks/:project/areas/:area')
class ConstructionTasksController {
  constructor(private readonly db: Database) {}
  @Get()
  async list(@Actor() user: User, @Param('project') project: string, @Param('area') area: string) {
    const scope = await designArea(this.db,project,area);
    const [tasks,releases] = await Promise.all([
      this.db.constructionTask.findMany({where:{release:{areaId:scope.id}},include:taskInclude,orderBy:{updatedAt:'desc'}}),
      this.db.deliverableVersion.findMany({where:{areaId:scope.id,status:'PUBLISHED'},select:{
        id:true,serialNo:true,title:true,version:true,status:true,drawingName:true,
        models:{select:{modelVersion:{select:{id:true,modelCode:true,name:true,version:true}}}},
      },orderBy:[{code:'asc'},{version:'desc'}]}),
    ]);
    return { tasks,releases,people:canPage(user,'site.write',project,area,['construction/tasks'],true)?await people(this.db,scope):[] };
  }
  @Post()
  async create(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Body() value: unknown) {
    const scope = await designArea(this.db,project,area);
    const body = fields(value);
    const title = validName(body.title,'任务名称');
    const requirements = optionalDesignText(body.requirements,'任务要求',1200);
    if (!requirements) throw new BadRequestException('请填写任务要求。');
    const dueDate = optionalDate(body.dueDate);
    const assigneeId = accountId(body.assigneeId);
    const releaseId = accountId(body.releaseId);
    return this.db.$transaction(async tx=>{
      await lockArea(tx,scope.id);
      const person = (await people(tx,scope)).find(row=>row.id===assigneeId);
      if (!person) throw new BadRequestException('负责人须为该区域内有效的施工账号。');
      const release = await tx.deliverableVersion.findFirst({where:{id:releaseId,areaId:scope.id,status:'PUBLISHED'},select:{id:true}});
      if (!release) throw new BadRequestException('请选择该区域的现行发布成果。');
      const task = await tx.constructionTask.create({data:{releaseId,title,requirements,dueDate,assigneeId,assignee:person.name,creatorId:user.id,creator:user.name},include:taskInclude});
      await log(tx,user,'分发施工任务',task.id,person.name);
      return task;
    });
  }
  @Patch(':id/components')
  async linkComponents(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Param('id',ParseUUIDPipe) id: string, @Body() value: unknown) {
    const scope = await designArea(this.db,project,area);
    const body = fields(value);
    if (!Array.isArray(body.componentIds) || body.componentIds.length > 10000) {
      throw new BadRequestException('请选择要关联的构件，一张施工任务最多关联 10000 个。');
    }
    const componentIds = [...new Set(body.componentIds.map(accountId))];
    return this.db.$transaction(async tx => {
      await lockArea(tx, scope.id);
      const task = await tx.constructionTask.findFirst({where:{id,release:{areaId:scope.id}},include:{release:{select:{status:true}}}});
      if (!task) throw new NotFoundException('当前区域没有该任务。');
      if (!user.admin && user.id!==task.creatorId && user.id!==task.assigneeId) {
        throw new ForbiddenException('仅负责人或任务发起人可以调整任务构件。');
      }
      if (task.release.status !== 'PUBLISHED' || task.status === 'DONE') {
        throw new ConflictException('仅现行发布版中尚未完成的任务可以调整构件。');
      }
      if (body.updatedAt !== task.updatedAt.toISOString()) throw new ConflictException('任务已更新，请刷新后重试。');
      const count = await tx.modelComponent.count({
        where:{id:{in:componentIds},modelVersion:{deliverables:{some:{deliverableVersionId:task.releaseId}}}},
      });
      if (count !== componentIds.length) throw new BadRequestException('所选构件必须属于任务引用的发布成果。');
      const previous = await tx.constructionTaskComponent.findMany({where:{taskId:id},select:{componentId:true}});
      const priorIds = new Set(previous.map(item=>item.componentId));
      const nextIds = new Set(componentIds);
      const added = componentIds.filter(componentId=>!priorIds.has(componentId));
      const removed = [...priorIds].filter(componentId=>!nextIds.has(componentId));
      if (!added.length && !removed.length) return {updatedAt:task.updatedAt};
      await tx.constructionTaskComponent.deleteMany({where:{taskId:id,componentId:{in:removed}}});
      await tx.constructionTaskComponent.createMany({data:added.map(componentId=>({taskId:id,componentId}))});
      const updated = await tx.constructionTask.update({where:{id},data:{updatedAt:new Date()},select:{updatedAt:true}});
      await log(tx,user,'更新施工任务构件',id,'新增 '+added.length+' 个，移除 '+removed.length+' 个');
      return updated;
    });
  }

  @Patch(':id')
  async advance(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Param('id',ParseUUIDPipe) id: string, @Body() value: unknown) {
    const scope = await designArea(this.db,project,area);
    const requested = fields(value).status;
    const expected = requested==='IN_PROGRESS'?'OPEN':requested==='DONE'?'IN_PROGRESS':null;
    if (!expected || typeof requested!=='string') throw new BadRequestException('请选择开始或完成。');
    return this.db.$transaction(async tx=>{
      await lockArea(tx,scope.id);
      const task = await tx.constructionTask.findFirst({where:{id,release:{areaId:scope.id}}});
      if (!task) throw new NotFoundException('当前区域没有该任务。');
      if (!user.admin && user.id!==task.assigneeId && user.id!==task.creatorId) throw new ForbiddenException('仅负责人或任务发起人可以更新状态。');
      const changed = await tx.constructionTask.updateMany({where:{id,status:expected},data:{status:requested,...(requested==='DONE'?{completedAt:new Date()}:{})}});
      if (!changed.count) throw new ConflictException('任务状态已变化，请刷新。');
      await log(tx,user,requested==='DONE'?'完成施工任务':'开始施工任务',id);
      return tx.constructionTask.findUniqueOrThrow({where:{id},include:taskInclude});
    });
  }
}

@Module({imports:[DatabaseModule],controllers:[ConstructionTasksController]})
export class ConstructionTasksModule {}
