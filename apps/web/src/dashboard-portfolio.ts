import { computed,ref,shallowRef,watch,type Ref } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { read } from './api';
import { dateKey,issueStatus,taskTone,type DashboardData,type DashboardIssue,type DashboardModel } from './construction-dashboard';
import { account,permitted } from './session';
import type { SmartProject } from './smart-dashboard';
import type { StageActivity } from './dashboard-stage';

export const portfolioRiskCategories=[
  {id:'job',key:'overdue',label:'逾期任务',unit:'项'},
  {id:'issue',key:'issues',label:'现场问题',unit:'条'},
  {id:'review',key:'pending',label:'待复核',unit:'条'},
  {id:'material',key:'materialAlerts',label:'物料异常',unit:'项'},
] as const;
export type PortfolioRiskKind=typeof portfolioRiskCategories[number]['id'];
type RiskCounts=Pick<SmartProject,typeof portfolioRiskCategories[number]['key']>;
type PortfolioScope='all'|'risk';
type PortfolioSort='risk'|'name';

export function portfolioRiskTotal(row:RiskCounts){
  return portfolioRiskCategories.reduce((sum,type)=>sum+(row[type.key]??0),0);
}
export function filterPortfolio(rows:SmartProject[],search:string,scope:PortfolioScope,sort:PortfolioSort){
  const term=search.trim().toLocaleLowerCase();
  return rows.filter(row=>(scope!=='risk'||portfolioRiskTotal(row)>0)
    && [row.name,row.code,row.lead,...row.areas.map(area=>area.lead)].join(' ').toLocaleLowerCase().includes(term))
    .sort((a,b)=>(sort==='risk'?portfolioRiskTotal(b)-portfolioRiskTotal(a):0)||a.name.localeCompare(b.name,'zh-CN'));
}
export function portfolioIndicators(rows:SmartProject[]){
  const canSeeTasks=rows.some(row=>row.scheduled!==null);
  return [
    {label:'可见项目',icon:'projects',unit:'个项目',value:rows.length},
    {label:'有现行发布成果',icon:'workflow',unit:'个项目',value:rows.filter(row=>row.coverage>0).length},
    {label:'有需关注事项',icon:'alert',unit:'个项目',value:rows.filter(row=>portfolioRiskTotal(row)>0).length},
    {label:'有计划日期的任务',icon:'construction',unit:'项任务',value:canSeeTasks?rows.reduce((sum,row)=>sum+(row.scheduled??0),0):rows.length?'—':0},
  ];
}
export function usePortfolioDirectory(day:Ref<string>,enabled:Ref<boolean> = ref(true)){
  const data=shallowRef<{day:string;rows:SmartProject[]}>();
  const rows=computed(()=>data.value?.rows??[]);
  const loading=ref(false),error=ref(''),reload=ref(0);
  watch([day,enabled,()=>account.value?.id,reload],async([value,open,user],previous,onCleanup)=>{
    const controller=new AbortController();
    onCleanup(()=>controller.abort());
    if(value!==previous?.[0] || user!==previous?.[2])data.value=undefined;
    loading.value=open;error.value='';
    if(!open)return;
    try {
      const result=await read<NonNullable<typeof data.value>>('smart-dashboard/portfolio?day='+encodeURIComponent(value),controller.signal);
      if(!controller.signal.aborted)data.value=result;
    }catch(problem){
      if(!controller.signal.aborted)error.value=(problem as Error).message;
    }finally{
      if(!controller.signal.aborted)loading.value=false;
    }
  },{immediate:true});
  return {rows,loading,error,refresh:()=>reload.value++};
}
const areaPath=(project:string,area:string)=>encodeURIComponent(project)+'/areas/'+encodeURIComponent(area);
type ModelReference=Pick<DashboardModel,'id'|'modelCode'|'name'|'version'>;
export type PortfolioReleaseModels=Record<string,ModelReference[]>;
export async function readPortfolioModels(project:SmartProject,signal:AbortSignal):Promise<PortfolioReleaseModels>{
  const areas=project.areas.filter(area=>area.releases.length);
  const results=await Promise.all(areas.map(area=>read<DashboardData>('site/'+areaPath(project.code,area.code)+'/dashboard',signal)));
  return Object.fromEntries(results.flatMap((data,index)=>data.releases
    .filter(release=>release.status==='PUBLISHED' && areas[index].releases.some(item=>item.id===release.id))
    .map(release=>[release.id,release.models])));
}

export type PortfolioRiskItem={
  id:string; kind:PortfolioRiskKind; area:string; areaName:string; release:string|null;
  title:string; type:string; detail:string; when?:string; to?:RouteLocationRaw;
  part?:{code:string;modelVersionId:string}; issue?:DashboardIssue; componentId?:string;
};
export type PortfolioRiskDrill={selected:PortfolioRiskItem;rows:PortfolioRiskItem[]};
export type PortfolioSelection={project:SmartProject;day:string;risk?:PortfolioRiskDrill};

const reviewPages:Record<string,string[]> = {
  DAILY:['daily','activity'],PROGRESS:['activity','progress','sync'],RECTIFY:['activity'],
  CLASH:['activity','clash'],SIMULATION:['activity','simulation'],
};
const reviewLabels:Record<string,string>={DAILY:'施工日报',PROGRESS:'施工进度',RECTIFY:'整改复核',CLASH:'碰撞复核',SIMULATION:'施工模拟'};
const materialLabels:Record<string,string>={NO_DESIGN:'设计清单外采购',UNCONFIRMED:'设计量未确认',OVER_DESIGN:'采购超设计'};
type MaterialAlert={
  key:string;releaseId:string|null;area:{code:string;name:string};name:string;unit:string;design:string|null;purchase:string;alert:string|null;
};
type ReviewRow=StageActivity & {data:{componentId?:string|null}};

export async function readPortfolioRisks(project:SmartProject,day:string,kind:PortfolioRiskKind,signal:AbortSignal):Promise<PortfolioRiskItem[]>{
  const code=project.code;
  const category=portfolioRiskCategories.find(entry=>entry.id===kind)!;
  const areas=project.areas.filter(area=>Boolean(area[category.key]));
  if(!areas.length)return [];
  const links=(area:string,release:string|null)=>({project:code,area,day,release:release??undefined});
  if(kind==='material'){
    const data=await read<{entries:MaterialAlert[]}>('materials-overview/'+encodeURIComponent(code),signal);
    return data.entries.flatMap((item):PortfolioRiskItem[]=>{
      const area=areas.find(row=>row.code===item.area.code);
      if(!area || !item.alert || (item.releaseId && !area.releases.some(release=>release.id===item.releaseId)))return [];
      const type=materialLabels[item.alert]??'物料异常';
      return [{id:item.key,kind,area:area.code,areaName:area.name,release:item.releaseId,title:item.name,type,
        detail:'采购 '+item.purchase+' '+item.unit+' · 设计 '+(item.design??'—'),
        to:{path:'/modules/materials/overview',query:{...links(area.code,item.releaseId),alerts:'1',materialLine:item.key}}}];
    });
  }
  const results=await Promise.all(areas.map(async area=>{
    if(kind==='review'){
      const data=await read<{records:ReviewRow[];approvals:{id:string;subjectId:string;status:string}[]}>('site-activity/'+areaPath(code,area.code),signal);
      return data.records.flatMap((row):PortfolioRiskItem[]=>{
        if(row.status!=='PENDING' || dateKey(row.createdAt)>day || !area.releases.some(release=>release.id===row.releaseId))return [];
        const page=reviewPages[row.kind]?.find(name=>name!=='progress' && permitted('site.read',code,area.code,'construction/'+name));
        const approval=data.approvals.find(item=>item.subjectId===row.id && item.status==='PENDING');
        return [{id:row.id,kind,area:area.code,areaName:area.name,release:row.releaseId,title:row.title,
          type:reviewLabels[row.kind]??'待复核',detail:(row.serialNo??'—')+' · 待复核',when:row.createdAt,
          componentId:row.data?.componentId??undefined,
          to:page?{path:'/modules/construction/'+page,query:{...links(area.code,row.releaseId),record:row.id}}
            :approval?{name:'approval-detail',params:{id:approval.id},query:links(area.code,row.releaseId)}:undefined}];
      });
    }
    const perRelease=await Promise.all(area.releases.map(async release=>{
      const data=await read<DashboardData>('site/'+areaPath(code,area.code)+'/dashboard?release='+encodeURIComponent(release.id),signal);
      if(data.releaseId!==release.id || !data.releases.some(row=>row.id===release.id && row.status==='PUBLISHED'))return [];
      const query=links(area.code,release.id);
      if(kind==='job')return (data.tasks??[]).filter(row=>dateKey(row.createdAt)<=day && taskTone(row,day)==='late')
        .map((row):PortfolioRiskItem=>({id:row.id,kind,area:area.code,areaName:area.name,release:release.id,title:row.title,type:'工期逾期',
          detail:(row.serialNo??'—')+' · '+row.assignee,when:row.dueDate??undefined,part:row.components[0]?.component,
          to:{path:'/modules/construction/tasks',query:{...query,record:row.id,overdue:'1'}}}));
      return (data.issues??[]).filter(row=>row.status!=='RESOLVED')
        .map((row):PortfolioRiskItem=>({id:row.id,kind,area:area.code,areaName:area.name,release:release.id,title:row.title,type:issueStatus[row.status]??'现场问题',
          detail:(row.serialNo??'—')+' · '+(row.component?.name??area.name),when:row.updatedAt,part:row.component??undefined,issue:row,
          to:permitted('site.read',code,area.code,'construction/issues')?{path:'/modules/construction/issues',query:{...query,issue:row.id}}:undefined}));
    }));
    return perRelease.flat();
  }));
  return results.flat().sort((a,b)=>kind==='job'?(a.when??'').localeCompare(b.when??''):(b.when??'').localeCompare(a.when??''));
}
