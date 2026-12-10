import {dateKey,finished,type DashboardTask} from './construction-dashboard';
import type {DesignTask} from './design';
import type {Floor} from './ifc-preview';
import type {StageActivity,StageStock} from './dashboard-stage';
export type ModelView='model'|'xray'|'section'|'floor'|'interior';
export const modelViews=['model','xray','section','floor','interior'] as const;
export const offsetDay=(day:string,days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10);
const businessDay=(value?:string|null)=>value?dateKey(value):'';

export function designTimeline(tasks:DesignTask[], day:string) {
  const dates=[-28,-21,-14,-7,0].map(days=>offsetDay(day,days));
  const records=tasks.map(task=>{
    const events=task.submissions.flatMap(submission=>submission.events??[]);
    const review=events.filter(event=>['APPROVED','PUBLISHED'].includes(event.action)).map(event=>businessDay(event.createdAt)).sort()[0];
    return {due:task.dueDate?.slice(0,10),review};
  });
  return {
    dates, planned:dates.map(date=>records.filter(({due})=>due && due<=date).length),
    actual:dates.map(date=>records.filter(({review})=>review && review<=date).length),
  };
}

export function floorTasks(floors:Floor[],tasks:DashboardTask[],model:string,day:string) {
  const perPart=new Map<string,Set<DashboardTask>>();
  for(const task of tasks)for(const {component} of task.components){
    if(component.modelVersionId!==model)continue;
    const linked=perPart.get(component.code)??new Set<DashboardTask>();
    linked.add(task);
    perPart.set(component.code,linked);
  }
  return [...floors].reverse().map(floor=>{
    const linked=new Set(floor.parts.flatMap(code=>[...(perPart.get(code)??[])]));
    return {id:floor.id,name:floor.name,total:linked.size,done:[...linked].filter(task=>finished(task,day)).length};
  });
}

export function approvalTotals(tasks:DesignTask[], activities:StageActivity[], stocks:StageStock[], day:string){
  const design=tasks.flatMap(task=>task.submissions).filter(row=>row.submittedAt && businessDay(row.submittedAt)<=day);
  const releases=design.flatMap(row=>row.releaseRequests??[]).filter(row=>row.createdAt && businessDay(row.createdAt)<=day);
  const rows=[
    ...design.map(row=>row.status==='IN_REVIEW'?'PENDING':['APPROVED','PUBLISHED','SUPERSEDED'].includes(row.status)?'APPROVED':row.status==='REJECTED'?'RETURNED':row.status),
    ...releases.map(row=>row.status),
    ...activities.filter(row=>businessDay(row.createdAt)<=day).map(row=>row.status),
    ...stocks.filter(row=>row.createdAt && businessDay(row.createdAt)<=day && row.kind!=='TRANSFER_RECEIPT').map(row=>row.status),
  ];
  return {pending:rows.filter(status=>status==='PENDING').length,
    approved:rows.filter(status=>status==='APPROVED').length,
    returned:rows.filter(status=>['RETURNED','DENIED','REJECTED','CANCELLED','WITHDRAWN'].includes(status)).length};
}

export function clashTimeline(records:StageActivity[],day:string) {
  const ends=Array.from({length:6},(_,index)=>offsetDay(day,(index-5)*7));
  const rows=records.filter(row=>row.kind==='CLASH');
  const perWeek=ends.map(end=>{
    const start=offsetDay(end,-6);
    return rows.filter(row=>{const submitted=businessDay(row.createdAt);return submitted>=start && submitted<=end;});
  });
  return {dates:ends,added:perWeek.map(rows=>rows.length),approved:perWeek.map(rows=>rows.filter(row=>row.status==='APPROVED').length)};
}
