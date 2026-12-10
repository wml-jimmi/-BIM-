import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, StreamableFile } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Actor, can, canPage, type User } from './access';
import { Database } from './database.module';

type Binding = {area:string; modelCode:string};
type Point = [number,number];
type Building = {id:string; label:string; outline:Point[]; center:Point; bindings:Binding[]};
type Plan = {
  title:string; reference:string; viewBox:[number,number,number,number]; boundary:Point[];
  roads:{points:Point[]; label?:string}[]; entrances:{point:Point; label:string}[]; buildings:Building[];
};
const directory=resolve('.local','site-plans');
const writes=new Map<string,Promise<unknown>>();
const previewPages=['bim/viewer'];
const sitePages=['construction/model'];

function canPreview(user:User,project:string,area:string) {
  return canPage(user,'bim.read',project,area,previewPages);
}
function canSite(user:User,project:string,area:string) {
  return canPage(user,'site.read',project,area,sitePages);
}
function absent(error:NodeJS.ErrnoException) {
  if(error.code==='ENOENT')return null;
  throw error;
}
async function loadPlan(path:string):Promise<Plan|null> {
  const text=await readFile(join(path,'plan.json'),'utf8').catch(absent);
  return text===null?null:JSON.parse(text) as Plan;
}

@Controller('smart-dashboard/:project')
export class SitePlanController {
  constructor(private readonly database:Database){}

  private async projectScope(user:User,project:string) {
    const record=await this.database.project.findUnique({
      where:{code:project,deletedAt:null},
      select:{id:true,areas:{select:{id:true,code:true,name:true},orderBy:{code:'asc'}}},
    });
    if(!record)throw new NotFoundException('项目不存在。');
    const areas=record.areas.filter(row=>canSite(user,project,row.code));
    if (!user.admin && !areas.length && !canPage(user,'site.read',project,undefined,sitePages)) {
      throw new ForbiddenException('当前账号没有项目驾驶舱访问权限。');
    }
    return {path:join(directory,record.id),areas};
  }

  @Get('site-plan')
  async plan(@Actor() user:User,@Param('project') project:string) {
    const scope=await this.projectScope(user,project);
    const plan=await loadPlan(scope.path);
    if(!plan)return {plan:null};
    const usable=new Set(scope.areas.map(row=>row.code));
    const ids=scope.areas.map(row=>row.id);
    const [releases,available,jobs]=await Promise.all([this.database.deliverableVersion.findMany({
      where:{areaId:{in:ids},status:'PUBLISHED'},
      orderBy:[{submittedAt:{sort:'desc',nulls:'last'}},{version:'desc'}],
      select:{id:true,areaId:true,title:true,version:true,models:{select:{modelVersion:{select:{modelCode:true,id:true,ifcPreviewKey:true}}}}},
    }),this.database.modelVersion.findMany({where:{areaId:{in:ids}},select:{areaId:true,modelCode:true,ifcPreviewKey:true}}),
      this.database.rvtImport.findMany({where:{areaId:{in:ids}},select:{areaId:true,code:true,status:true},orderBy:{version:'desc'}})]);
    const matching=(building:Building)=>building.bindings.filter(row=>usable.has(row.area));
    const buildings=plan.buildings.map(building=>{
      const bindings=matching(building);
      const published=bindings.flatMap(binding=>{
        const area=scope.areas.find(row=>row.code===binding.area)!;
        return releases.filter(row=>row.areaId===area.id).flatMap(row=>row.models
          .filter(({modelVersion})=>modelVersion.modelCode===binding.modelCode).map(({modelVersion})=>({
            area:binding.area, release:row.id, model:modelVersion.id, preview:Boolean(modelVersion.ifcPreviewKey),
          })));
      });
      const eligible=bindings.filter(row=>canPreview(user,project,row.area));
      const matches=(areaId:string,modelCode:string)=>eligible.some(row=>row.modelCode===modelCode && scope.areas.find(a=>a.id===areaId)?.code===row.area);
      const related=jobs.filter(row=>matches(row.areaId,row.code));
      const previewState=available.some(row=>row.ifcPreviewKey&&matches(row.areaId,row.modelCode))?'ready'
        :related.some(row=>row.status==='CONVERTING')?'processing'
        :related.some(row=>row.status==='FAILED')?'failed':related.some(row=>row.status==='RECEIVED')?'received':'bound';
      const visibleBindings=bindings.filter(row=>canPreview(user,project,row.area) ||
        published.some(item=>item.area===row.area && releases.some(release=>release.id===item.release &&
          release.models.some(({modelVersion})=>modelVersion.id===item.model && modelVersion.modelCode===row.modelCode))));
      return {...building,bindings:visibleBindings,bound:Boolean(bindings.length),published,previewState};
    });
    return {plan:{...plan,buildings},mayEdit:can(user,'project.manage',project)};
  }

  @Get('site-plan/source')
  async source(@Actor() user:User,@Param('project') project:string) {
    const scope=await this.projectScope(user,project);
    const plan=await loadPlan(scope.path);
    if(!plan)throw new NotFoundException('暂无总平面原图。');
    return new StreamableFile(createReadStream(join(scope.path,'source.pdf')),{type:'application/pdf',disposition:'inline'});
  }

  @Get('site-plan/options')
  async options(@Actor() user:User,@Param('project') project:string) {
    const scope=await this.projectScope(user,project);
    if(!can(user,'project.manage',project))throw new ForbiddenException('需要项目管理权限。');
    const areas=scope.areas.filter(row=>canPreview(user,project,row.code));
    const ids=areas.map(row=>row.id);
    const [models,jobs]=await Promise.all([
      this.database.modelVersion.findMany({where:{areaId:{in:ids}},select:{areaId:true,modelCode:true,name:true,version:true},orderBy:{version:'desc'}}),
      this.database.rvtImport.findMany({where:{areaId:{in:ids}},select:{areaId:true,code:true,name:true,version:true},orderBy:{version:'desc'}}),
    ]);
    const choices=new Map<string,Binding&{name:string;areaName:string}>();
    for(const {areaId,modelCode,name} of [...models,...jobs.map(({code,...row})=>({...row,modelCode:code}))]){
      const area=areas.find(row=>row.id===areaId)!;
      const key=area.code+'/'+modelCode;
      if(!choices.has(key))choices.set(key,{area:area.code,modelCode,name,areaName:area.name});
    }
    return [...choices.values()];
  }

  @Patch('site-plan/buildings/:building')
  async bind(@Actor() user:User,@Param('project') project:string,@Param('building') id:string,@Body() input:unknown) {
    const scope=await this.projectScope(user,project);
    const options=await this.options(user,project);
    const raw=(input as {bindings?:unknown}|null)?.bindings;
    if(!Array.isArray(raw)||raw.length>20)throw new BadRequestException('每栋楼最多绑定 20 组区域与模型。');
    const bindings:Binding[]=[];
    for(const entry of raw){
      const found=options.find(row=>row.area===entry?.area && row.modelCode===entry?.modelCode);
      if(!found || bindings.some(row=>row.area===found.area && row.modelCode===found.modelCode))throw new BadRequestException('请选择有权管理的区域与模型，且不可重复。');
      bindings.push({area:found.area,modelCode:found.modelCode});
    }
    const job=(writes.get(scope.path)??Promise.resolve()).catch(()=>undefined).then(async()=>{
      const plan=await loadPlan(scope.path);
      const building=plan?.buildings.find(row=>row.id===id);
      if(!plan||!building)throw new NotFoundException('总平面上没有此楼栋。');
      const editable=new Set(options.map(row=>row.area+'/'+row.modelCode));
      const zones=new Set(scope.areas.filter(row=>canPreview(user,project,row.code)).map(row=>row.code));
      building.bindings=[...building.bindings.filter(row=>!editable.has(row.area+'/'+row.modelCode) && !zones.has(row.area)),...bindings];
      const file=join(scope.path,'plan.json');
      const temp=file+'.'+randomUUID()+'.tmp';
      try{await writeFile(temp,JSON.stringify(plan,null,2),{flag:'wx'});await rename(temp,file);}
      finally{await unlink(temp).catch(()=>undefined);}
    });
    writes.set(scope.path,job);
    try{await job;}
    finally{if(writes.get(scope.path)===job)writes.delete(scope.path);}
    return this.plan(user,project);
  }

  @Get('areas/:area/preview-models')
  async previewModels(@Actor() user:User,@Param('project') project:string,@Param('area') area:string) {
    if(!canSite(user,project,area))throw new ForbiddenException('当前账号没有该区域的大屏权限。');
    if(!canPreview(user,project,area))return [];
    const scope=await this.database.area.findFirst({where:{code:area,project:{code:project,deletedAt:null}},select:{id:true}});
    if(!scope)throw new NotFoundException('区域不存在。');
    const [models, jobs]=await Promise.all([
      this.database.modelVersion.findMany({
        where:{areaId:scope.id},orderBy:[{version:'desc'},{modelCode:'asc'}],
        select:{id:true,modelCode:true,name:true,version:true,ifcPreviewKey:true,_count:{select:{components:true}},
          rvtImport:{select:{status:true,discipline:true}},deliverables:{select:{deliverableVersion:{select:{status:true}}}}},
      }),
      this.database.rvtImport.findMany({
        where:{areaId:scope.id,modelVersion:null},orderBy:{version:'desc'},
        select:{id:true,code:true,name:true,version:true,status:true,discipline:true,message:true},
      }),
    ]);
    return [
      ...models.map(({ifcPreviewKey,_count,rvtImport,deliverables,...row})=>({...row,hasPreview:Boolean(ifcPreviewKey),
        componentCount:_count.components,discipline:rvtImport?.discipline??null,processing:rvtImport?.status??'READY',
        current:deliverables.some(link=>link.deliverableVersion.status==='PUBLISHED'),
        historical:deliverables.some(link=>link.deliverableVersion.status==='SUPERSEDED')})),
      ...jobs.map(({code,status,...row})=>({...row,modelCode:code,hasPreview:false,componentCount:0,processing:status,current:false,historical:false})),
    ];
  }
}

