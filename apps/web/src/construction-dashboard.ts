export type DashboardModel = {
  id:string; modelCode:string; name:string; version:number; discipline:string|null; hasPreview:boolean; componentCount:number;
};
export type DashboardRelease = {
  id:string; serialNo:string|null; title:string; version:number; status:'PUBLISHED'|'SUPERSEDED';
  drawingName:string|null; models:DashboardModel[]; siteProgress:{percent:number;updatedAt:string}|null;
};
export type DashboardComponent = {id:string; code:string; name:string; modelVersionId:string; ifcType:string|null; componentType:{name:string}|null};
export type DashboardTask = {
  id:string; serialNo:string|null; title:string; assignee:string; assigneeId:string; creatorId:string;
  createdAt:string; updatedAt:string; completedAt:string|null; dueDate:string|null; status:'OPEN'|'IN_PROGRESS'|'DONE';
  components:{componentId:string; component:Pick<DashboardComponent,'name'|'code'|'modelVersionId'>}[];
};
export type DashboardIssue = {id:string; serialNo:string|null; status:string; title:string; updatedAt:string; component:DashboardComponent|null};
export type ProgressEvent = {id:string; percent:number; createdAt:string};
export type DashboardData = {
  releases:DashboardRelease[]; releaseId:string|null; tasks:DashboardTask[]|null; issues:DashboardIssue[]|null;
  progress:ProgressEvent[]; pending:{id:string;serialNo:string|null;percent:number|null;createdAt:string}[];
};
export type Tone = 'late'|'doing'|'done'|'planned'|'issue';
export const taskStatus = { OPEN:'待开始', IN_PROGRESS:'进行中', DONE:'已完成' };
export const issueStatus:Record<string,string> = {OPEN:'待处理',IN_PROGRESS:'整改中',VERIFYING:'待复核',RESOLVED:'已关闭'};
export const toneInfo: Record<Tone,{name:string;color:string}> = {
  late:{name:'已逾期',color:'#f87171'}, doing:{name:'进行中',color:'#fbbf57'}, done:{name:'已完成',color:'#4bd4aa'},
  planned:{name:'待开始',color:'#60a5fa'}, issue:{name:'未关闭问题',color:'#f78fb7'},
};
const localDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
export function dateKey(value: string|Date) { return localDate.format(new Date(value)); }
export function finished(task:DashboardTask, day:string) {
  return task.status==='DONE' && dateKey(task.completedAt??task.updatedAt)<=day;
}
export function taskTone(task:DashboardTask, day:string): Exclude<Tone,'issue'> {
  if (finished(task,day)) return 'done';
  if (task.dueDate && task.dueDate.slice(0,10)<day) return 'late';
  return task.status==='IN_PROGRESS' ? 'doing' : 'planned';
}
