import type { LocationQueryRaw } from 'vue-router';
import type { SiteEvidence } from './api';
export const dashboardTopics = [
  {id:'overview',label:'幕墙总览',icon:'overview'},
  {id:'health',label:'构件健康',icon:'pulse'},
  {id:'thermal',label:'热工与能耗',icon:'zone'},
  {id:'environment',label:'环境响应',icon:'alert'},
  {id:'inspection',label:'运维巡检',icon:'check'},
] as const;
export type DashboardTopic=typeof dashboardTopics[number]['id'];
export const topicMetric:Record<string,string[]> = {
  health:['displacement','strain','glass'],thermal:['glass','solar','cooling','indoor'],environment:['pressure','rain','leak'],
};
export type SmartRelease={id:string;title:string;version:number;serialNo:string|null;models:number;progress:number|null;updatedAt:string|null};
type Counts={tasks:number|null;scheduled:number|null;due:number|null;completed:number|null;overdue:number|null;issues:number|null;pending:number|null;materialAlerts:number|null;lead:string|null};
export type SmartArea=Counts & {code:string;name:string;building:string|null;facade:string|null;releases:SmartRelease[]};
export type SmartProject=Counts & {code:string;name:string;areas:SmartArea[];coverage:number;latest:string|null};
export type FinanceDemo={project:string;source:'mock';connected:false;contract:number;received:number;paid:number;cost:number;labor:number;currency:string};
export type Coverage={area:string;floor?:string;model?:string;part?:string};
export type SmartCamera={channel:string;name:string;installation:string;state:'ready'|'offline'|'unbound';coverage:Coverage[];configured:boolean};
export type Meter={key:string;label:string;unit:string;values:number[];limit:number|null};
export type QuantityReport={id:string;serialNo:string;status:string;workDate:string;workQuantity:string;workApprovedAt:string|null;createdAt:string};
export type WorkPackage={id:string;taskId:string;workStep:string;unit:string;total:string;createdAt:string;
  task:{title:string;serialNo:string|null};plan:{day:string;quantity:string}[];reports:QuantityReport[]};
export type SmartContext={
  mock:{source:'mock';connected:false;observedAt:string;meters:Meter[];wind:string};
  inspectionDemo:{id:string;title:string;status:string}[];
  cameras:SmartCamera[];areas:{code:string;name:string}[];work:WorkPackage[];
  daily:{id:string;serialNo:string|null;title:string;status:string;date:string|null;createdAt:string}[];
  media:{issue:string;title:string;name:string;updatedAt:string;url:string;capture?:SiteEvidence['capture']}[];
};
const key='curtain-smart-dashboard-return';
const allowed=['range','topic','day','release','model','floor','part','overlay','dashFilter','camera','channel','center','backPath','task','issue','taskFilter','bimMode','primaryRisk'];
function savedScopes() {
  try{return JSON.parse(sessionStorage.getItem(key)??'{}') as Record<string,Record<string,string>>;}catch{return {};}
}
export function recallDashboard(project:string,area:string) {
  const entries=savedScopes();
  return entries[project+'/'+area]??{};
}
export function saveDashboardState(project:string,area:string,state:Record<string,string>) {
  try {
    const current=savedScopes();
    current[project+'/'+area]=Object.fromEntries(allowed.filter(key=>typeof state[key]==='string'&&state[key]).map(key=>[key,state[key]]));
    sessionStorage.setItem(key,JSON.stringify(current));
  } catch { /* URL filters continue to work with browser storage disabled. */ }
}
export function stringQuery(value:unknown){return typeof value==='string'?value:'';}
export function dayQuery(value:unknown){const day=stringQuery(value);return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day?day:'';}
export function portfolioLink(query:LocationQueryRaw={}) {return {path:'/modules/construction/portfolio',query};}

const dayFormatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
export function reportDay(value:string){return dayFormatter.format(new Date(value));}
export function quantityAt(pkg:WorkPackage,day:string) {
  const planned=Number(pkg.plan.filter(row=>row.day<=day).at(-1)?.quantity??0);
  const reported=pkg.reports.filter(row=>row.workDate?.slice(0,10)<=day);
  const approved=reported.filter(row=>row.status==='APPROVED' && row.workApprovedAt && reportDay(row.workApprovedAt)<=day);
  return {planned,actual:approved.reduce((n,row)=>n+Number(row.workQuantity),0),pending:reported.filter(row=>row.status==='PENDING').length};
}
