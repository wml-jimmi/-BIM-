import { ref,shallowRef,watch,type Ref } from 'vue';
import { read } from './api';
export const drillGroups={
  design:{title:'设计与审批',path:'/modules/workflow/tasks'},
  site:{title:'施工与反馈',path:'/modules/construction/tasks'},
  materials:{title:'物料与库存',path:'/modules/materials/overview'},
  procurement:{title:'采购管理',path:'/modules/procurement/orders'},
} as const;
export type DrillGroup=keyof typeof drillGroups;
export type DrillRow={id:string;group:DrillGroup;area:string;kind:string;title:string;state:string;day:string;detail:string;amount?:number;unit?:string};
export type DrillArea={area:string;name:string;floors:{name:string;due:number;done:number}[];
  taskTotals:{done:number;doing:number;planned:number;late:number};trend:{day:string;plan:number;actual:number}[]};
export type DrillData={title:string;groups:DrillGroup[];areas:DrillArea[];records:DrillRow[]};
export function useProjectDrill(project:Ref<string>){
  const drill=shallowRef<DrillData>();
  const problem=ref('');
  watch(project,async(code,_,clean)=>{
    const controller=new AbortController();clean(()=>controller.abort());
    drill.value=undefined;problem.value='';
    if(code!=='BYJC-01')return;
    try{const data=await read<DrillData>('project-drill/'+encodeURIComponent(code),controller.signal);if(!controller.signal.aborted)drill.value=data;}
    catch(error){if(!controller.signal.aborted)problem.value=(error as Error).message;}
  },{immediate:true});
  return {drill,problem};
}
