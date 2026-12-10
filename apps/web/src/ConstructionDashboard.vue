<script setup lang="ts">
import { computed, nextTick, reactive, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { read, write } from './api';
import { taskState,useDesignScope,type DesignTask } from './design';
import { brandMark } from './appearance';
import { account, fieldMode, permitted } from './session';
import { dateKey, finished, issueStatus, taskStatus, taskTone, toneInfo,
  type DashboardComponent, type DashboardData, type DashboardIssue, type DashboardTask, type Tone } from './construction-dashboard';
import ConstructionModel from './ConstructionModel.vue';
import RecordDialog from './RecordDialog.vue';
import UiIcon from './UiIcon.vue';
import './construction-dashboard.css';
import './smart-dashboard.css';
import './dashboard-stage.css';
import './dashboard-cockpit.css';
import './dashboard-overview.css';
import './project-cockpit.css';
import DashboardPlanning from './DashboardPlanning.vue';
import DashboardCoordination from './DashboardCoordination.vue';
import DashboardModelWorkbench from './DashboardModelWorkbench.vue';
import { designTimeline,modelViews,offsetDay,type ModelView } from './dashboard-cockpit';
import type { Floor } from './ifc-preview';
import DashboardStageRing from './DashboardStageRing.vue';
import { stageColors,reviewStatus,stockPage,stockKind,type StageActivity,type StageStock } from './dashboard-stage';
import DashboardCampus from './DashboardCampus.vue';
import DashboardSitePlan from './DashboardSitePlan.vue';
import DashboardResizeTile from './DashboardResizeTile.vue';
import DashboardRestoredPanels from './DashboardRestoredPanels.vue';
import DashboardBusinessOverview from './DashboardBusinessOverview.vue';
import './dashboard-unified.css';
import { useProjectDrill } from './project-drill';
import './cockpit-polish.css';
import './cockpit-layout.css';
import DashboardBimPreview from './DashboardBimPreview.vue';
import {planResource,previewResource,previewStatus,type PreviewModel,type SitePlanResponse,type PlanBuilding} from './site-plan';
import { groupBuildings } from './campus';
import DashboardProjectSummary from './DashboardProjectSummary.vue';
import DashboardCompanyDrawer from './DashboardCompanyDrawer.vue';
import { portfolioRiskCategories,type PortfolioSelection,type PortfolioRiskDrill,type PortfolioRiskItem } from './dashboard-portfolio';
import DashboardMonitor from './DashboardMonitor.vue';
import DashboardMedia from './DashboardMedia.vue';
import DashboardTrend from './DashboardTrend.vue';
import DashboardWorkPlans from './DashboardWorkPlans.vue';
import { dashboardTopics,dayQuery,recallDashboard,saveDashboardState,quantityAt,reportDay,
  type Coverage,type DashboardTopic,type SmartContext,type SmartProject } from './smart-dashboard';

const route=useRoute(), router=useRouter();
const enteredByHistory=Boolean(window.history.state?.forward)
  || (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming|undefined)?.type==='back_forward';
let restoreOnEntry=enteredByHistory;
const {project,area,projects,areas,isScopeLoading,scopeError,loadScope,changeProject,changeArea,modelsPath}=useDesignScope(true,(code,zone)=>permitted('site.read',code,zone.code,'construction/model'));
const {drill,problem:drillError}=useProjectDrill(project);
const resetLayout=ref(0),videoDialog=ref(false);
const previewMonitorParts=shallowRef<DashboardComponent[]>([]);
const previewMonitorTarget=ref<{code:string;request:number}|null>(null);
const dashboardProjects=computed(()=>projects.value.filter(item=>permitted('site.read',item.code,undefined,'construction/model')));
const topic=ref<DashboardTopic>('overview');
const riskOnly=ref(false);
const support=shallowRef<SmartContext>();
const projectSummary=shallowRef<SmartProject>();
const campusView=ref(route.query.campus==='building' || !!(route.query.part || route.query.floor || route.query.issue || route.query.task || route.query.release) ? 'building' : 'campus');
const sitePlan=shallowRef<SitePlanResponse>();
const planLoading=ref(true);
const planError=ref('');
const planBuilding=ref('');
const previewId=ref('');
const previewRows=shallowRef<PreviewModel[]>([]);
const previewLoading=ref(false),previewError=ref('');
const chosenPlanBuilding=computed(()=>sitePlan.value?.plan?.buildings.find(row=>row.id===planBuilding.value));
const multiBuilding=computed(()=>groupBuildings(projectSummary.value?.areas??[]).filter(row=>row.id!=='unassigned').length>1);
const campusOpen=computed(()=>!workbench.value && (Boolean(sitePlan.value?.plan)||multiBuilding.value) && campusView.value==='campus');
const campusRisk=shallowRef<PortfolioRiskItem>();
const supportError=ref(''),summaryError=ref('');
const mediaView=ref(false),workbench=ref(false),eventAt=ref('');
const workbenchScopeOpen=ref(false);
const trendView=ref<'construction'|'design'>('construction');
const cockpitModelModes=[
  {id:'xray',label:'结构透视'},
  {id:'section',label:'楼层剖切'},
  {id:'floor',label:'楼层独览'},
] as const;
const folded=reactive({trend:false,floors:false,milestones:false,risks:false});
const topicMenu=ref<HTMLDetailsElement>();
const visualToolsOpen=ref(false);
const businessViews=[
  {id:'progress',label:'施工排程与工程量',icon:'construction'},
  {id:'risks',label:'全部风险',icon:'alert'},
  {id:'records',label:'施工日报与复核',icon:'workflow'},
  {id:'approvals',label:'设计与审批',icon:'flow'},
  {id:'materials',label:'采购与物料',icon:'materials'},
  {id:'version',label:'模型与发布版本',icon:'bim'},
  {id:'project',label:'全项目汇总',icon:'overview'},
] as const;
const business=ref<typeof businessViews[number]['id']>();
const companyOpen=ref(false);
const companyRisk=shallowRef<PortfolioRiskDrill>();
const companyRiskLabel=computed(()=>portfolioRiskCategories.find(type=>type.id===companyRisk.value?.selected.kind)?.label);
const riskFilter=ref<'all'|'jobs'|'issues'>('all');
const workbenchOverlay=ref<'model'|'tasks'|'issues'>('model');
const bimView=ref<ModelView>('model');
const initialMode=ref<ModelView>('model');
const focusedChannel=ref('');
const floorId=ref(''),availableFloors=shallowRef<Floor[]>([]);
const monitored=shallowRef<ReadonlyMap<string,string>>();
const floorTarget=ref<{id:string;request:number}|null>(null);
const pendingCoverage=ref<Coverage>();
const initialFloor=ref(''),initialCamera=ref('');
const restored=ref(false);
const modelViewer=ref<InstanceType<typeof ConstructionModel>>();
const context=computed(()=>({project:project.value,area:area.value}));
const base=computed(()=>project.value && area.value?encodeURIComponent(project.value)+'/areas/'+encodeURIComponent(area.value):'');
const matchingScope=computed(()=>route.query.project===project.value && route.query.area===area.value);
const requestId=computed(()=>matchingScope.value && typeof route.query.release==='string'?route.query.release:'');
const releaseQuery=computed(()=>({...context.value,release:release.value?.id}));
const data=shallowRef<DashboardData>();
const components=shallowRef<DashboardComponent[]>([]);
type MaterialRow={key:string;releaseId:string|null;area:{code:string};alert:string|null;design:string|null;purchase:string;name:string;unit:string};
const materialRows=shallowRef<MaterialRow[]>();
const selection=ref('');
const locate=ref<{code:string;request:number}|null>(null);
const floorCodes=shallowRef<string[]|null>(null);
const modelId=ref('');
const today=dateKey(new Date());
const date=ref(today);
const onDate=computed(()=>dayQuery(date.value)||today);
const mode=ref<'model'|'tasks'|'issues'>('model');
const full=ref<HTMLElement>();
const fullscreen=ref(false);
const loading=ref(false), error=ref(''), revision=ref(0), modelError=ref(''), pendingComponents=ref(false);
const refreshed=ref(''), reportError=ref('');
const tasksFilter=ref<'all'|'late'|'done'|'part'>('all');
const showAllTasks=ref(false);
const activeTaskId=ref('');
const activeIssueId=ref('');
const activeIssue=computed(()=>data.value?.issues?.find(row=>row.id===activeIssueId.value));
const activeTask=computed(()=>data.value?.tasks?.find(task=>task.id===activeTaskId.value));
const release=computed(()=>data.value?.releases.find(item=>item.id===data.value?.releaseId));
const model=computed(()=>release.value?.models.find(item=>item.id===modelId.value));
const selectedAreaBindings=computed(()=>chosenPlanBuilding.value?.bindings.filter(row=>row.area===area.value)??[]);
const previewOptions=computed(()=>previewRows.value.filter(row=>!chosenPlanBuilding.value || selectedAreaBindings.value.some(link=>link.modelCode===row.modelCode)));
const previewOnlyOptions=computed(()=>previewOptions.value.filter(row=>!release.value?.models.some(link=>link.id===row.id)));
const activePreview=computed(()=>previewOnlyOptions.value.find(row=>row.id===previewId.value)
  ?? (!release.value && !loading.value ? previewOptions.value.find(row=>row.hasPreview && !row.historical) ?? previewOptions.value[0] : undefined));
const planLanding=computed(()=>!workbench.value && campusView.value==='campus' && planLoading.value);
const modelParts=computed(()=>components.value.filter(item=>item.modelVersionId===modelId.value));
const part=computed(()=>modelParts.value.find(item=>item.code===selection.value));
const partLevel=computed(()=>{const code=part.value?.code;return code?availableFloors.value.find(level=>level.parts.includes(code)):undefined;});
const partTasks=computed(()=>part.value?data.value?.tasks?.filter(task=>task.components.some(item=>item.componentId===part.value?.id))??[]:[]);
const partIssues=computed(()=>part.value?data.value?.issues?.filter(issue=>issue.component?.id===part.value?.id)??[]:[]);
const demoScope=computed(()=>campusOpen.value?'':area.value);
const drillShown=computed(()=>Boolean(drill.value?.areas.length));
const restoredMode=computed(()=>!workbench.value&&!planLanding.value&&(campusOpen.value||Boolean(activePreview.value)||!release.value));
const restoredTrend=computed(()=>{
  if(!campusOpen.value)return progressTotals.value?trendDays.value.map((day,i)=>({day,...progressTrend.value[i]})):[];
  const summary=projectSummary.value;
  return summary?.coverage && summary.due!==null && summary.completed!==null?[{day:onDate.value,plan:summary.due,actual:summary.completed}]:[];
});
const restoredFloors=computed(()=>availableFloors.value.map(row=>{
  const parts=new Set(row.parts);
  const tasks=allTasks.value.filter(task=>task.components.some(link=>link.component.modelVersionId===modelId.value && parts.has(link.component.code)));
  return {id:row.id,name:row.name,due:tasks.length,done:tasks.filter(task=>finished(task,onDate.value)).length};
}));
const restoredTasks=computed(()=>{
  if(!campusOpen.value)return taskRings.value;
  const summary=projectSummary.value;
  if(!summary?.coverage)return [{label:'正式任务',value:null,color:'#6a91ae'}];
  return [{label:'有计划任务已完成',value:summary.completed,color:stageColors.mint},{label:'逾期任务',value:summary.overdue,color:stageColors.coral}];
});
const canTasks=computed(()=>permitted('site.read',project.value,area.value,'construction/tasks'));
const canProgress=computed(()=>permitted('site.read',project.value,area.value,'construction/progress'));
const attachableIssues=computed(()=>release.value?.status==='PUBLISHED' && permitted('site.write',project.value,area.value,'construction/issues',true)
  && fieldMode('site.evidence',project.value,area.value)==='edit'
  ? (data.value?.issues??[]).filter(row=>row.status==='OPEN'||row.status==='IN_PROGRESS') : []);
const canIssues=computed(()=>permitted('site.read',project.value,area.value,'construction/issues'));
const canMaterial=computed(()=>permitted('materials.read',project.value,area.value,'materials/overview'));
const canWriteTasks=computed(()=>permitted('site.write',project.value,area.value,'construction/tasks',true));
const staged=shallowRef(new Set<string>());
const picker=ref(false), pickerSearch=ref(''), pickerScope=ref<'floor'|'model'|'release'>('model'), pickerPage=ref(0);
const binding=ref(false), bindingError=ref('');
const canBind=computed(()=>Boolean(canWriteTasks.value && release.value?.status==='PUBLISHED' && activeTask.value && activeTask.value.status!=='DONE'
  && (account.value?.admin || [activeTask.value.creatorId,activeTask.value.assigneeId].includes(account.value?.id??''))));
const eligiblePicker=computed(()=>{
  const term=pickerSearch.value.trim().toLowerCase();
  const within=pickerScope.value==='release'?components.value:modelParts.value;
  const floor=pickerScope.value==='floor' && floorCodes.value?new Set(floorCodes.value):null;
  return within.filter(item=>(!floor || floor.has(item.code)) && (!term || (item.name+' '+item.code).toLowerCase().includes(term)));
});
const visibleOptions=computed(()=>eligiblePicker.value.slice(pickerPage.value*16,pickerPage.value*16+16));
const points=computed(()=>data.value?.progress.filter(item=>dateKey(item.createdAt)<=onDate.value).slice(-8)??[]);
const recorded=computed(()=>{
  const current=release.value?.siteProgress;
  return points.value.at(-1)??(current && dateKey(current.updatedAt)<=onDate.value ?
    {id:'current',percent:current.percent,createdAt:current.updatedAt} : undefined);
});
const allTasks=computed(()=>data.value?.tasks??[]);
const datedTasks=computed(()=>allTasks.value.filter(task=>dateKey(task.createdAt)<=onDate.value));
const taskCounts=computed(()=>{
  const scheduled=datedTasks.value.filter(task=>task.dueDate);
  const due=scheduled.filter(task=>task.dueDate!.slice(0,10)<=onDate.value).length;
  const done=scheduled.filter(task=>finished(task,onDate.value)).length;
  return {scheduled:scheduled.length,due,done,late:datedTasks.value.filter(task=>taskTone(task,onDate.value)==='late').length,
    ratio:scheduled.length?Math.round(1000*(done-due)/scheduled.length)/10:0};
});
const unresolved=computed(()=>data.value?.issues?.filter(item=>item.status!=='RESOLVED')??[]);
const assignedComponents=computed(()=>new Set(allTasks.value.flatMap(task=>task.components.map(item=>item.componentId))).size);
const materials=computed(()=>materialRows.value?.filter(row=>row.releaseId===release.value?.id && row.area.code===area.value));
const alerts=computed(()=>materials.value?.filter(row=>row.alert)??[]);
const currentProjectName=computed(()=>projects.value.find(row=>row.code===project.value)?.name);
const currentAreaName=computed(()=>areas.value.find(row=>row.code===area.value)?.name);
const canBimDetails=computed(()=>permitted('bim.read',project.value,area.value,'bim/viewer'));
const canBimLibrary=computed(()=>permitted('bim.read',project.value,area.value,'bim/models'));
const canDesign=computed(()=>permitted('design.read',project.value,area.value,'workflow/tasks'));
const canActivity=computed(()=>permitted('site.read',project.value,area.value,'construction/activity'));
const canDaily=computed(()=>permitted('site.read',project.value,area.value,'construction/daily'));
const canStock=computed(()=>['procurement/orders','procurement/receipts','procurement/other-receipt','materials/issue','materials/consume',
  'materials/return','materials/count','materials/stock','materials/trace','materials/overview'].some(path=>permitted('materials.read',project.value,area.value,path)));
const designTasks=shallowRef<DesignTask[]>();
const designTrend=computed(()=>designTimeline(designTasks.value??[],onDate.value));
type LibraryModel={modelId:string|null;code:string;version:number;format:string;area:{code:string}};
const libraryModels=shallowRef<LibraryModel[]>();
const siteRecords=shallowRef<StageActivity[]>();
const stockRecords=shallowRef<StageStock[]>();
const recordsToday=computed(()=>siteRecords.value?.filter(row=>row.releaseId===release.value?.id && dateKey(row.createdAt)<=onDate.value));
const diaryRows=computed(()=>recordsToday.value?.filter(item=>item.kind==='DAILY').sort((a,b)=>(b.data.date??b.createdAt).localeCompare(a.data.date??a.createdAt))??[]);
const reviewRows=computed(()=>recordsToday.value?.filter(item=>item.kind!=='DAILY')??[]);
const stageStock=computed(()=>stockRecords.value?.filter(row=>row.releaseId===release.value?.id || (row.kind==='OTHER_RECEIPT' && release.value?.status==='PUBLISHED')));
const taskRings=computed(()=>[
  {label:'已完成',value:datedTasks.value.filter(task=>finished(task,onDate.value)).length,color:stageColors.mint},
  {label:'进行中',value:datedTasks.value.filter(task=>taskTone(task,onDate.value)==='doing').length,color:stageColors.blue},
  {label:'待开始',value:datedTasks.value.filter(task=>taskTone(task,onDate.value)==='planned').length,color:stageColors.amber},
  {label:'已逾期',value:taskCounts.value.late,color:stageColors.coral},
]);
const reviewRings=computed(()=>[
  {label:'待复核',value:reviewRows.value.filter(row=>row.status==='PENDING').length,color:stageColors.amber},
  {label:'已生效',value:reviewRows.value.filter(row=>row.status==='APPROVED').length,color:stageColors.mint},
  {label:'其他结果',value:reviewRows.value.filter(row=>!['APPROVED','PENDING'].includes(row.status)).length,color:stageColors.blue},
]);
const stockMetrics=computed(()=>[
  {label:'采购申请',kind:['ORDER'],path:'/modules/procurement/orders'},
  {label:'到货验收',kind:['RECEIPT'],path:'/modules/procurement/receipts'},
  {label:'物料领用',kind:['ISSUE'],path:'/modules/materials/issue'},
  {label:'消耗登记',kind:['CONSUME'],path:'/modules/materials/consume'},
].filter(item=>permitted('materials.read',project.value,area.value,item.path.slice(9))).map(item=>({...item,
  effective:stageStock.value?.filter(row=>item.kind.includes(row.kind) && row.status==='APPROVED' && row.arrivalOutcome!=='REJECTED').length,
  waiting:stageStock.value?.filter(row=>item.kind.includes(row.kind) && row.status==='PENDING').length,
})));
const recentStock=computed(()=>stageStock.value?.filter(row=>permitted('materials.read',project.value,area.value,stockPage(row.kind).slice(9)))??[]);
const designRecent=computed(()=>[...(designTasks.value??[])].sort((a,b)=>(b.assignedAt??'').localeCompare(a.assignedAt??'')).slice(0,4));
const workScope=computed(()=>{
  const eligible=support.value?.work.filter(row=>reportDay(row.createdAt)<=onDate.value)??[];
  const first=eligible.find(row=>row.plan.length);
  return first ? eligible.filter(row=>row.workStep===first.workStep && row.unit===first.unit) : [];
});
const quantityTotals=(rows:SmartContext['work'],day:string)=>rows.reduce((result,row)=>{
  if(reportDay(row.createdAt)>day)return result;
  const {planned,actual}=quantityAt(row,day);
  return {plan:result.plan+planned,actual:result.actual+actual};
},{plan:0,actual:0});
const workSnapshot=computed(()=>{
  const first=workScope.value[0];
  if(first)return {unit:first.unit,step:first.workStep,...quantityTotals(workScope.value,onDate.value)};
});
const trendDays=computed(()=>[-4,-3,-2,-1,0].map(offset=>offsetDay(onDate.value,offset)));
const progressUnit=computed(()=>workSnapshot.value?.unit??'项');
const progressContext=computed(()=>workSnapshot.value
  ? workSnapshot.value.step+' · 工程量（'+progressUnit.value+'）'
  : '有计划日期的施工任务（项）');
const taskProgressAt=(day:string)=>{
  const rows=allTasks.value.filter(task=>task.dueDate && dateKey(task.createdAt)<=day);
  return {plan:rows.filter(task=>task.dueDate!.slice(0,10)<=day).length,actual:rows.filter(task=>finished(task,day)).length};
};
const progressTotals=computed(()=>workSnapshot.value??(taskCounts.value.scheduled?taskProgressAt(onDate.value):undefined));
const progressTrend=computed(()=>trendDays.value.map(day=>workSnapshot.value?quantityTotals(workScope.value,day):taskProgressAt(day)));
const partProgress=computed(()=>{
  const ids=new Set(partTasks.value.map(task=>task.id));
  const rows=support.value?.work.filter(row=>ids.has(row.taskId) && reportDay(row.createdAt)<=onDate.value)??[];
  const groups=new Map<string,SmartContext['work']>();
  for(const row of rows){
    const key=row.workStep+'（'+row.unit+'）';
    const group=groups.get(key)??[];
    group.push(row);
    groups.set(key,group);
  }
  if(!groups.size && partTasks.value.length){
    return [{label:'关联施工任务（项）',plan:partTasks.value.filter(task=>task.dueDate && task.dueDate.slice(0,10)<=onDate.value).length,
      actual:partTasks.value.filter(task=>finished(task,onDate.value)).length}];
  }
  return [...groups].map(([label,rows])=>({label,...quantityTotals(rows,onDate.value)}));
});
const workbenchProps=computed(()=>workbench.value?{
  ...context.value,release:release.value?.id??'',model:modelId.value,version:model.value?.version??0,
  floors:availableFloors.value,floor:floorId.value,parts:modelParts.value,part:part.value,stocks:stockRecords.value,
  canMaterial:canMaterial.value,canBim:canBimDetails.value,
}:{});
type Risk={id:string;title:string;type:string;kind:'job'|'issue'|'clash'|'material'|'review';when?:string;detail:string;to?:RouteLocationRaw;part?:{code:string;modelVersionId:string};issue?:DashboardIssue};
const focusedRisk=shallowRef<Risk>();
const risks=computed<Risk[]>(()=>{
  const tasks=datedTasks.value.filter(row=>taskTone(row,onDate.value)==='late').map(row=>(
    {id:row.id,title:row.title,type:'工期逾期',kind:'job' as const,when:row.dueDate??undefined,detail:(row.serialNo??'—')+' · 负责人 '+row.assignee,
      to:{path:'/modules/construction/tasks',query:{...releaseQuery.value,record:row.id}},part:row.components[0]?.component}
  ));
  const issues=unresolved.value.map(row=>(
    {id:row.id,title:row.title,type:issueStatus[row.status]??'现场问题',kind:'issue' as const,when:row.updatedAt,detail:(row.serialNo??'—')+' · '+(row.component?.name??'区域问题'),
      to:{path:'/modules/construction/issues',query:{...releaseQuery.value,issue:row.id}},part:row.component??undefined,issue:row}
  ));
  const materials=alerts.value.map(row=>(
    {id:row.key,title:row.name,type:'物料异常',kind:'material' as const,detail:'采购 '+row.purchase+' '+row.unit+' · 设计 '+(row.design??'—'),
      to:{path:'/modules/materials/overview',query:{...releaseQuery.value,alerts:'1',materialLine:row.key}}}
  ));
  const pending=canActivity.value?reviewRows.value.filter(row=>row.kind==='CLASH'&&row.status==='PENDING').map(row=>(
    {id:row.id,title:row.title,type:'碰撞待复核',kind:'clash' as const,when:row.createdAt,detail:'施工复核单 · '+(row.serialNo??'—'),
      to:{path:'/modules/construction/activity',query:{...releaseQuery.value,record:row.id}}}
  )):[];
  tasks.sort((a,b)=>(a.when??'').localeCompare(b.when??''));
  return [...issues.filter(row=>row.issue?.status==='OPEN').slice(0,2),...tasks,...issues.filter(row=>row.issue?.status!=='OPEN'),
    ...issues.filter(row=>row.issue?.status==='OPEN').slice(2),...pending,...materials];
});
const riskBreakdown=computed(()=>[
  {kind:'job',label:'逾期任务'},
  {kind:'issue',label:'现场问题'},
  {kind:'clash',label:'碰撞待复核'},
  {kind:'material',label:'物料异常'},
].map(item=>({...item,count:risks.value.filter(row=>row.kind===item.kind).length})).filter(item=>item.count>0));
const primaryRisks=computed(()=>risks.value.filter(row=>riskFilter.value==='all' || row.kind===(riskFilter.value==='jobs'?'job':'issue')).slice(0,5));
const modelScopeLabel=computed(()=>{
  const scope=floorId.value;
  if(scope==='all')return '整栋 IFC 几何';
  if(scope==='exterior')return 'IFC 标记的外部构件';
  if(scope==='overview')return '楼层轮廓概览';
  if(scope==='legacy')return 'IFC 预览已转换的范围';
  return availableFloors.value.find(level=>level.id===scope)?.name??'当前 IFC 预览范围';
});
const milestones=computed(()=>{
  const submission=designTasks.value?.flatMap(row=>row.submissions).find(row=>row.id===release.value?.id);
  const events=submission?.events??[];
  const eventDate=(action:string)=>events.filter(row=>row.action===action).map(row=>row.createdAt).sort().at(-1);
  const safeDate=(timestamp?:string|null)=>timestamp?dateKey(timestamp):undefined;
  const reviews=recordsToday.value?.filter(row=>row.status==='APPROVED');
  const accepted=stageStock.value?.filter(row=>row.kind==='RECEIPT'&&row.status==='APPROVED'&&row.arrivalOutcome!=='REJECTED' && (!row.createdAt || dateKey(row.createdAt)<=onDate.value));
  return [
    {label:'IFC 模型准备',done:Boolean(model.value?.hasPreview),note:model.value?'V'+model.value.version:'等待模型',date:undefined},
    {label:'设计成果送审',done:Boolean(submission?.submittedAt && dateKey(submission.submittedAt)<=onDate.value),note:canDesign.value?'送审记录':'设计权限',date:safeDate(submission?.submittedAt)},
    {label:'成果发布归档',done:Boolean(release.value && (!eventDate('PUBLISHED') || dateKey(eventDate('PUBLISHED')!)<=onDate.value)),note:release.value?'V'+release.value.version+' · '+(release.value.status==='PUBLISHED'?'现行':'历史'):'待发布',date:safeDate(eventDate('PUBLISHED'))},
    {label:'施工记录复核',done:Boolean(reviews?.length),note:reviews?reviews.length+' 条已通过':'待复核',date:undefined},
    {label:'采购验收到货',done:Boolean(accepted?.length),note:accepted?accepted.length+' 张已生效':'暂无可见验收',date:undefined},
  ].filter(step=>step.done);
});

function changeCockpitModelView(view:ModelView){
  mediaView.value=false;
  const floor=partLevel.value?.id??availableFloors.value.find(item=>item.id===floorId.value)?.id;
  clearPart();
  monitored.value=undefined;
  modelViewer.value?.go(view,floor);
}

function showWorkbench(open:boolean){
  initialFloor.value=floorId.value;
  initialMode.value=bimView.value;
  initialCamera.value=JSON.stringify(modelViewer.value?.camera()??null);
  floorTarget.value=null;
  locate.value=null;
  mediaView.value=false;
  workbenchScopeOpen.value=false;
  workbench.value=open;
  void router.replace({query:{...route.query,center:open?'workbench':'bim'}});
  void nextTick(()=>full.value?.querySelector('header')?.scrollIntoView({block:'nearest'}));
}
function focusFloor(id:string) {
  mediaView.value=false;
  if(!id){floorTarget.value=null;modelViewer.value?.go('model');return;}
  if(!availableFloors.value.some(row=>row.id===id))return;
  floorTarget.value={id,request:(floorTarget.value?.request??0)+1};
}
function browseWorkbenchFloor(id:string){
  if(id && selection.value && !availableFloors.value.find(row=>row.id===id)?.parts.includes(selection.value))selectPart('');
  locate.value=null;
  focusFloor(id);
}
function inspectPartLevel(view:'floor'|'interior'){
  if(!partLevel.value)return;
  mediaView.value=false;
  modelViewer.value?.go(view,partLevel.value.id);
}
function locateRisk(row:Risk){
  business.value=undefined;
  visualToolsOpen.value=false;
  mediaView.value=false;
  monitored.value=undefined;
  clearPart();
  const target=row.part;
  if(row.issue)chooseIssue(row.issue);
  else if(target){mode.value='tasks';locatePart(target.modelVersionId,target.code);}
  focusedRisk.value=row;
  if(!target)focusFloor('');
}
function clearPart(){
  locate.value=null;
  selectPart('');
  activeIssueId.value='';
  focusedRisk.value=undefined;
}
function locateFloor(id:string){
  clearPart();
  monitored.value=undefined;
  focusFloor(id);
}
function changeOverlay(value:typeof mode.value){
  mediaView.value=false;
  monitored.value=undefined;
  mode.value=value;
  if(value==='model')locateFloor('');
}
function filterRisks(value:typeof riskFilter.value){
  folded.risks=false;
  clearPart();
  riskFilter.value=riskFilter.value===value?'all':value;
  changeOverlay(value==='jobs'?'tasks':'issues');
}
function selectModelPart(code:string){
  if(!code){clearPart();return;}
  if(focusedRisk.value?.part?.code!==code){focusedRisk.value=undefined;activeIssueId.value='';}
  visualToolsOpen.value=false;
  selectPart(code);
}
function openSchedule(task:DashboardTask){
  business.value=undefined;
  openTask(task,true);
}
const amount=(value:number)=>Number(value.toFixed(6)).toLocaleString('zh-CN');
watch([base,canDesign,canActivity,canDaily,canStock,canBimLibrary,revision],([path,design,activity,daily,stock,bim],_,cleanup)=>{
  const controller=new AbortController();cleanup(()=>controller.abort());
  designTasks.value=undefined;siteRecords.value=undefined;stockRecords.value=undefined;libraryModels.value=undefined;
  if(!path)return;
  function loadCard<T>(resource:string,apply:(value:T)=>void){
    void read<T>(resource,controller.signal).then(value=>{if(!controller.signal.aborted)apply(value);}).catch(()=>undefined);
  }
  if(design)loadCard<DesignTask[]>('design/'+path+'/tasks',value=>designTasks.value=value);
  if(activity||daily)loadCard<{records:StageActivity[]}>('site-activity/'+path,value=>siteRecords.value=value.records);
  if(stock)loadCard<{records:StageStock[]}>('stock/'+path,value=>stockRecords.value=value.records);
  if(bim)loadCard<{rows:LibraryModel[]}>('bim/'+encodeURIComponent(project.value)+'/inventory',
    value=>libraryModels.value=value.rows.filter(row=>row.area.code===area.value && row.modelId));
},{immediate:true});
const modelColors=computed(()=>{
  if (!workbench.value && monitored.value) return monitored.value;
  const overlay=workbench.value?workbenchOverlay.value:mode.value;
  if (overlay==='model') return undefined;
  const colors=new Map<string,string>();
  if(overlay==='issues') {
    for(const issue of unresolved.value) if(issue.component?.modelVersionId===modelId.value) colors.set(issue.component.code,toneInfo.issue.color);
  } else {
    const priority:Record<string,number>={done:0,planned:1,doing:2,late:3};
    const byCode=new Map<string,Tone>();
    for(const task of datedTasks.value) {
      const tone=taskTone(task,onDate.value);
      for(const item of task.components) if(item.component.modelVersionId===modelId.value) {
        if (priority[tone]>(priority[byCode.get(item.component.code)??'']??-1)) byCode.set(item.component.code,tone);
      }
    }
    for(const [code,tone] of byCode) colors.set(code,toneInfo[tone].color);
  }
  return colors;
});
const shownTasks=computed(()=>{
  let rows=datedTasks.value;
  if(tasksFilter.value==='late') rows=rows.filter(task=>taskTone(task,onDate.value)==='late');
  if(tasksFilter.value==='done') rows=rows.filter(task=>finished(task,onDate.value));
  if(tasksFilter.value==='part') rows=rows.filter(task=>partTasks.value.includes(task));
  return showAllTasks.value?rows:rows.slice(0,5);
});

watch(()=>activePreview.value?.id,()=>{previewMonitorParts.value=[];previewMonitorTarget.value=null;});
const currentTopic=computed(()=>dashboardTopics.find(item=>item.id===topic.value));
function displayState() {
  if ((route.query.project && route.query.project !== project.value) || (route.query.area && route.query.area !== area.value)) return {};
  const saved=recallDashboard(project.value,area.value+'/cockpit');
  const fromRoute=Object.fromEntries(['topic','day','model','floor','part','camera','channel','dashFilter','range','release','overlay','center','task','issue','taskFilter','bimMode','primaryRisk']
    .flatMap(key=>typeof route.query[key]==='string'?[[key,route.query[key] as string]]:[]));
  const explicitLocation=fromRoute.floor||fromRoute.part||fromRoute.camera;
  if(restoreOnEntry && !explicitLocation && saved.backPath===route.fullPath && (!fromRoute.release || fromRoute.release===saved.release)){
    return {...fromRoute,...saved,day:fromRoute.day??saved.day};
  }
  return fromRoute;
}
function initializeDisplay(){
  if(restored.value || !project.value || !area.value)return;
  const state=displayState();
  topic.value=dashboardTopics.find(item=>item.id===state.topic)?.id??'overview';
  date.value=dayQuery(state.day)||today;
  riskOnly.value=state.dashFilter==='risk';
  mode.value=state.overlay==='tasks'||state.overlay==='issues'?state.overlay:'model';
  tasksFilter.value=state.dashFilter==='risk'?'late':'all';
  riskFilter.value=state.primaryRisk==='jobs'||state.primaryRisk==='issues'?state.primaryRisk:state.dashFilter==='risk'?'jobs':'all';
  mediaView.value=state.center==='video';
  workbench.value=(route.query.center??state.center)==='workbench';
  focusedChannel.value=state.channel??'';
  restored.value=true;
}
watch([project,area],initializeDisplay,{immediate:true});
function remember(){
  if(!project.value || !area.value)return;
  saveDashboardState(project.value,area.value+'/cockpit',{
    topic:topic.value,day:onDate.value,release:release.value?.id??'',
    model:modelId.value,floor:floorId.value,part:selection.value,overlay:mode.value,dashFilter:riskOnly.value?'risk':'',
    camera:JSON.stringify(modelViewer.value?.camera()??null),channel:focusedChannel.value,center:mediaView.value?'video':workbench.value?'workbench':'bim',bimMode:bimView.value,
    backPath:route.fullPath,task:activeTaskId.value,issue:activeIssueId.value,taskFilter:tasksFilter.value,primaryRisk:riskFilter.value,
  });
}
onBeforeRouteLeave(()=>{remember();});
onBeforeRouteUpdate((to,from)=>{if(to.path!==from.path)remember();});
watch([project,onDate,revision],async([code,day],previous,cleanup)=>{
  const controller=new AbortController();cleanup(()=>controller.abort());summaryError.value='';
  if(code!==previous?.[0])projectSummary.value=undefined;
  if(!code)return;
  try{
    const response=await read<{record:SmartProject}>('smart-dashboard/'+encodeURIComponent(code)+'?day='+encodeURIComponent(day),controller.signal);
    if(controller.signal.aborted)return;
    projectSummary.value=response.record;
  }catch(problem){if(!controller.signal.aborted)summaryError.value=(problem as Error).message;}
},{immediate:true});
watch([base,()=>release.value?.id,onDate,revision],async([path,id,day],previous,cleanup)=>{
  const controller=new AbortController();cleanup(()=>controller.abort());supportError.value='';
  if(path!==previous?.[0] || id!==previous?.[1])support.value=undefined;
  if(!path)return;
  try{
    const query=new URLSearchParams({day});
    if(id)query.set('release',id);
    const response=await read<SmartContext>('smart-dashboard/'+path+'/context?'+query,controller.signal);
    if(!controller.signal.aborted)support.value=response;
  }catch(problem){if(!controller.signal.aborted)supportError.value=(problem as Error).message;}
},{immediate:true});
watch([project,revision],async([code],previous,clean)=>{
  const controller=new AbortController();clean(()=>controller.abort());
  if(code!==previous?.[0]){sitePlan.value=undefined;planBuilding.value='';}
  planLoading.value=Boolean(code);planError.value='';
  if(!code)return;
  try{const result=await read<SitePlanResponse>(planResource(code),controller.signal);if(!controller.signal.aborted)sitePlan.value=result;}
  catch(error){if(!controller.signal.aborted)planError.value=(error as Error).message;}
  finally{if(!controller.signal.aborted)planLoading.value=false;}
},{immediate:true});
watch([base,revision],async([path],previous,clean)=>{
  const controller=new AbortController();clean(()=>controller.abort());
  if(path!==previous?.[0]){previewRows.value=[];previewId.value='';}
  previewError.value='';previewLoading.value=Boolean(path);
  if(!path)return;
  try{const rows=await read<PreviewModel[]>(previewResource(project.value,area.value),controller.signal);if(!controller.signal.aborted)previewRows.value=rows;}
  catch(error){if(!controller.signal.aborted)previewError.value=(error as Error).message;}
  finally{if(!controller.signal.aborted)previewLoading.value=false;}
},{immediate:true});
let planRequest=0;
const intendedModel=ref('');
async function openPlanBuilding(building:PlanBuilding,preferredArea?:string){
  const request=++planRequest;
  planBuilding.value=building.id;
  previewId.value='';
  const current=building.published.find(row=>row.area===preferredArea && row.preview)
    ?? building.published.find(row=>row.area===preferredArea)
    ?? (!preferredArea ? building.published.find(row=>row.preview) ?? building.published[0] : undefined);
  const areas=[...new Set(building.bindings.map(row=>row.area))];
  let target=current?.area??preferredArea??areas[0];
  if(!current&&!preferredArea&&areas.length>1){
    const results=await Promise.all(areas.map(async code=>({
      code,models:await read<PreviewModel[]>(previewResource(project.value,code)).catch(()=>[]),
    })));
    if(request!==planRequest)return;
    target=results.find(row=>row.models.some(model=>model.hasPreview && building.bindings.some(link=>link.area===row.code && link.modelCode===model.modelCode)))?.code??target;
  }
  if(!target || request!==planRequest)return;
  intendedModel.value=current?.model??'';
  business.value=undefined;
  changeTopic('overview');
  mediaView.value=false;
  campusView.value='building';
  openArea(target,current?.release);
  if(current?.model && release.value?.id===current.release)chooseModel(current.model);
}
function openAuxiliary(code:string){
  planBuilding.value='';previewId.value='';intendedModel.value='';campusView.value='building';openArea(code);
}
function openRestoredArea(code:string){
  const building=sitePlan.value?.plan?.buildings.find(row=>row.bindings.some(link=>link.area===code));
  if(building)void openPlanBuilding(building,code);
  else if(sitePlan.value?.plan)openAuxiliary(code);
  else enterCampusBuilding(code);
}
function backToPlan(){
  planRequest++;
  previewId.value='';
  intendedModel.value='';
  campusView.value='campus';
}
function openArea(code:string,version?:string) {
  if(code===area.value && version){changeRelease(version);return;}
  if(code===area.value)return;
  restoreOnEntry=false;
  changeArea(code,false);
  void router.replace({query:{...route.query,...context.value,release:version,model:undefined,part:undefined,floor:undefined,camera:undefined,channel:undefined,task:undefined,issue:undefined}});
}
function enterCampusBuilding(code:string,version?:string) {
  campusView.value='building';
  openArea(code,version);
}
function selectCampusRisk(row:PortfolioRiskItem) {
  previewId.value='';
  if(sitePlan.value?.plan)planBuilding.value=sitePlan.value.plan.buildings.find(item=>item.bindings.some(link=>link.area===row.area))?.id??'';
  if(!row.part && !row.componentId) {
    if(row.area!==area.value || (row.release && row.release!==release.value?.id))openArea(row.area,row.release??undefined);
    companyRisk.value={selected:row,rows:[row]};
    business.value='risks';
    return;
  }
  campusRisk.value=row;
  enterCampusBuilding(row.area,row.release??undefined);
}
watch([area,release,components,campusRisk,loading,pendingComponents],()=>{
  const row=campusRisk.value;
  if(!row || loading.value || row.area!==area.value || row.release!==release.value?.id || pendingComponents.value)return;
  campusRisk.value=undefined;
  const part=portfolioRiskPart(row);
  if(part)locateRisk({...row,part});
  else {companyRisk.value={selected:row,rows:[row]};business.value='risks';}
},{flush:'post'});
function drillArea(code:string,version?:string) {
  business.value=undefined;
  if(multiBuilding.value)campusView.value='building';
  openArea(code,version);
}
async function selectProject(code:string,day=onDate.value,zone?:string,version?:string){
  if(!dashboardProjects.value.some(item=>item.code===code))return false;
  restoreOnEntry=false;
  if(code!==project.value){campusView.value=zone?'building':'campus';previewId.value='';planRequest++;}
  date.value=day;
  await changeProject(code,false,zone);
  if(project.value!==code || scopeError.value)return false;
  await router.replace({query:{project:code,area:area.value||undefined,day,center:workbench.value?'workbench':undefined,
    release:zone===area.value?version:undefined}});
  return !zone || zone===area.value;
}
async function switchFromCompany(selection:PortfolioSelection){
  companyOpen.value=false;
  companyRisk.value=undefined;
  business.value=undefined;
  changeTopic('overview');
  mode.value='model';
  riskOnly.value=false;
  riskFilter.value='all';
  const pick=selection.risk?.selected;
  if(pick && !selection.project.areas.some(item=>item.code===pick.area))return;
  const selected=await selectProject(selection.project.code,selection.day,pick?.area,pick?.release??undefined);
  if(selected && selection.risk){
    campusView.value='building';
    companyRisk.value=selection.risk;
    business.value='risks';
  }
}
function blurTopicMenu(event:FocusEvent){
  const menu=topicMenu.value;
  if(menu && (!(event.relatedTarget instanceof Node) || !menu.contains(event.relatedTarget)))menu.removeAttribute('open');
}
function openCockpitBusiness(){
  topicMenu.value?.removeAttribute('open');
  const section=document.getElementById('cockpit-business');
  if(section) {
    section.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'});
    return;
  }
  openBusiness(release.value?'progress':'project');
}
function openBusiness(view:typeof businessViews[number]['id']){
  companyRisk.value=undefined;
  business.value=view;
}
function openCompany(){
  business.value=undefined;
  companyRisk.value=undefined;
  companyOpen.value=true;
}
function portfolioRiskPart(row:PortfolioRiskItem){
  if(row.area!==area.value || row.release!==release.value?.id)return;
  const part=row.part;
  return components.value.find(item=>part?item.code===part.code && item.modelVersionId===part.modelVersionId:item.id===row.componentId);
}
function locateCompanyRisk(row:PortfolioRiskItem){
  const part=portfolioRiskPart(row);
  if(part)locateRisk({...row,part});
}
function changeDay(day:string){
  date.value=dayQuery(day)||today;
  void router.replace({query:{...route.query,...context.value,day:date.value}});
}
function contextualVideo() {
  topicMenu.value?.removeAttribute('open');
  topic.value='overview';
  if(!area.value)return;
  focusedChannel.value='';mediaView.value=false;videoDialog.value=true;
}
function videoCoverage(item:Coverage){
  videoDialog.value=false;
  if(campusOpen.value){
    const link=sitePlan.value?.plan?.buildings.find(row=>row.bindings.some(binding=>binding.area===item.area));
    if(link)void openPlanBuilding(link,item.area);
    else if(sitePlan.value?.plan)openAuxiliary(item.area);
    else enterCampusBuilding(item.area);
  }
  focusCoverage(item);
}
function focusCoverage(item:Coverage) {
  if(item.area!==area.value) {
    pendingCoverage.value=item;openArea(item.area);return;
  }
  mediaView.value=false;
  if(item.model && release.value?.models.some(model=>model.id===item.model))chooseModel(item.model);
  if(item.floor)floorTarget.value={id:item.floor,request:(floorTarget.value?.request??0)+1};
  if(item.part)locatePart(modelId.value,item.part);
  else selection.value='';
}
watch([area,model,components],()=>{
  const item=pendingCoverage.value;
  if(item && item.area===area.value && model.value && components.value.length) {
    pendingCoverage.value=undefined;focusCoverage(item);
  }
});
function changeTopic(value:DashboardTopic){
  topicMenu.value?.removeAttribute('open');
  topic.value=value;monitored.value=undefined;mediaView.value=false;
}
function showTopicPart(code:string){
  topic.value='overview';
  if(activePreview.value){previewMonitorTarget.value={code,request:(previewMonitorTarget.value?.request??0)+1};return;}
  locatePart(modelId.value,code);
}
function refresh() { revision.value++; }
function syncFull() { fullscreen.value=document.fullscreenElement===full.value; }
async function toggleFull() {
  reportError.value='';
  try {
    if(fullscreen.value) await document.exitFullscreen();
    else await full.value?.requestFullscreen();
  } catch { reportError.value='浏览器当前无法进入全屏。'; }
}
onMounted(()=>{
  document.addEventListener('fullscreenchange',syncFull);
  window.addEventListener('curtain-work-changed',refresh);
});
onUnmounted(()=>{
  document.removeEventListener('fullscreenchange',syncFull);
  window.removeEventListener('curtain-work-changed',refresh);
});
watch(base,(_next,previous)=>{
  data.value=undefined; components.value=[]; modelId.value=''; selection.value=''; locate.value=null; floorCodes.value=null;
  activeTaskId.value='';activeIssueId.value=''; refreshed.value='';eventAt.value='';focusedChannel.value=displayState().channel??'';
  support.value=undefined;availableFloors.value=[];floorId.value='';initialFloor.value='';initialCamera.value='';floorTarget.value=null;
  initialMode.value='model';focusedRisk.value=undefined;visualToolsOpen.value=false;monitored.value=undefined;
  if(previous){riskFilter.value='all';trendView.value='construction';}
});
watch([base,requestId,revision],async ([path,id],_,clean)=>{
  const controller=new AbortController();clean(()=>controller.abort());
  error.value='';loading.value=Boolean(path);
  if(!path)return;
  try{
    const next=await read<DashboardData>('site/'+path+'/dashboard'+(id?'?release='+encodeURIComponent(id):''),controller.signal);
    if(controller.signal.aborted)return;
    if(!next.releases.some(item=>item.id===next.releaseId && (item.status==='PUBLISHED' || item.id===id)))next.releaseId=null;
    const changed=next.releaseId!==data.value?.releaseId;
    data.value=next;
    const models=release.value?.models??[];
    const saved=displayState();
    const sameRelease=!saved.release || saved.release===next.releaseId;
    const target=sameRelease?saved.model??'':'';
    if(changed) {
      initialFloor.value=sameRelease?saved.floor??'':'';
      initialCamera.value=sameRelease?saved.camera??'':'';
      initialMode.value=sameRelease?modelViews.find(value=>value===saved.bimMode)??'model':'model';
    }
    if(changed || !models.some(item=>item.id===modelId.value)) {
      modelId.value=models.find(item=>item.id===intendedModel.value)?.id??models.find(item=>item.id===target)?.id??models.find(item=>item.hasPreview)?.id??models[0]?.id??'';
    }
    if(models.some(item=>item.id===intendedModel.value)){modelId.value=intendedModel.value;intendedModel.value='';}
    if(changed) {
      activeTaskId.value='';activeIssueId.value='';selection.value='';locate.value=null;floorCodes.value=null;
      focusedRisk.value=undefined;floorTarget.value=null;visualToolsOpen.value=false;
      const taskFilter=sameRelease?saved.taskFilter:'';
      tasksFilter.value=taskFilter==='late'||taskFilter==='done'||taskFilter==='part'?taskFilter:riskOnly.value?'late':'all';
      showAllTasks.value=false;
      const task=next.tasks?.find(item=>item.id===(sameRelease?saved.task:matchingScope.value?route.query.task:undefined));
      const issue=sameRelease?next.issues?.find(item=>item.id===saved.issue):undefined;
      if(task)openTask(task);
      if(issue){activeIssueId.value=issue.id;eventAt.value=issue.updatedAt;}else eventAt.value='';
    }
    refreshed.value=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'}).format(new Date());
  } catch(problem) {
    if(!controller.signal.aborted)error.value=(problem as Error).message;
  } finally { if(!controller.signal.aborted)loading.value=false; }
},{immediate:true});
watch([base,()=>release.value?.id],async ([path,id],_,clean)=>{
  const controller=new AbortController();clean(()=>controller.abort());
  components.value=[];modelError.value='';pendingComponents.value=Boolean(path && id);
  if(!path||!id)return;
  try{
    const next=await read<DashboardComponent[]>('site/'+path+'/releases/'+encodeURIComponent(id)+'/components',controller.signal);
    if(controller.signal.aborted)return;
    components.value=next;
    const saved=displayState();
    const code=(!saved.release || saved.release===id)?saved.part:'';
    const target=code?next.find(item=>item.modelVersionId===modelId.value && item.code===code)??(!saved.model?next.find(item=>item.code===code):undefined):undefined;
    if(target){
      if(initialCamera.value && target.modelVersionId===modelId.value)selection.value=target.code;
      else locatePart(target.modelVersionId,target.code);
    }
    else if(tasksFilter.value==='part')tasksFilter.value='all';
  }catch(problem){
    if(!controller.signal.aborted)modelError.value=(problem as Error).message;
  }finally{if(!controller.signal.aborted)pendingComponents.value=false;}
},{immediate:true});
watch([base,canMaterial,revision],async ([path,allowed],_,clean)=>{
  const controller=new AbortController();clean(()=>controller.abort());
  materialRows.value=undefined;
  if(!path||!allowed)return;
  try {
    const result=await read<{entries:MaterialRow[]}>('materials-overview/'+encodeURIComponent(project.value),controller.signal);
    if(!controller.signal.aborted)materialRows.value=result.entries;
  } catch { /* The material ledger remains available through its own page. */ }
},{immediate:true});
watch([pickerSearch,pickerScope],()=>pickerPage.value=0);

function changeRelease(id:string) {
  restoreOnEntry=false;
  if(id)void router.replace({query:{...route.query,...context.value,release:id,model:undefined,part:undefined,floor:undefined,camera:undefined,channel:undefined,task:undefined,issue:undefined,bimMode:undefined}});
}
function chooseModel(id:string) {
  if(modelId.value===id)return;
  modelId.value=id; selection.value=''; locate.value=null; floorCodes.value=null;floorTarget.value=null;
  if(tasksFilter.value==='part')tasksFilter.value='all';
  initialFloor.value='';initialCamera.value='';initialMode.value='model';
  void router.replace({query:{...route.query,...releaseQuery.value,model:id,part:undefined,floor:undefined,camera:undefined}});
}
function selectPart(code:string) {
  selection.value=code;
  if(tasksFilter.value==='part')tasksFilter.value='all';
}
function locatePart(modelVersionId:string,code:string) {
  chooseModel(modelVersionId);selectPart(code);
  locate.value={code,request:(locate.value?.request??0)+1};
}
function openTask(task:DashboardTask, goToModel=false) {
  activeTaskId.value=task.id; bindingError.value='';picker.value=false;
  if(goToModel) {
    const target=task.components.find(item=>item.component.modelVersionId===modelId.value)??task.components[0];
    if(target)locatePart(target.component.modelVersionId,target.component.code);
  }
}
function chooseIssue(issue:DashboardIssue) {
  activeIssueId.value=issue.id;eventAt.value=issue.updatedAt;
  if(!issue.component)return;
  mode.value='issues';eventAt.value=issue.updatedAt;locatePart(issue.component.modelVersionId,issue.component.code);
}
function beginBinding() {
  if(!activeTask.value)return;
  staged.value=new Set(activeTask.value.components.map(item=>item.componentId));
  pickerSearch.value='';pickerPage.value=0;pickerScope.value=floorCodes.value?'floor':model.value?'model':'release';picker.value=true;
}
function toggleBindings(ids:string[],checked:boolean) {
  const next=new Set(staged.value);
  for(const id of ids)if(checked)next.add(id);else next.delete(id);
  staged.value=next;
}
async function saveBinding() {
  if(!canBind.value || !activeTask.value || binding.value)return;
  const task=activeTask.value;
  const selectedBase=base.value;
  binding.value=true; bindingError.value='';
  try {
    await write('construction-tasks/'+selectedBase+'/'+task.id+'/components','PATCH',{componentIds:[...staged.value],updatedAt:task.updatedAt});
    if(base.value===selectedBase && activeTaskId.value===task.id)picker.value=false;
  }catch(problem){
    if(base.value===selectedBase && activeTaskId.value===task.id)bindingError.value=(problem as Error).message;
  }finally{binding.value=false;}
}
</script>
<template>
  <main ref="full" class="construction-dashboard screen-board screen-project" :class="workbench?'workbench-page':'progress-overview project-cockpit'" :aria-label="workbench?'BIM 与材料工作台':'项目数字驾驶舱'">
    <header v-if="workbench" class="workbench-header">
      <button class="dash-button workbench-back" type="button" @click="showWorkbench(false)">返回大屏</button>
      <div class="workbench-heading">
        <span class="screen-project-badge"><img :src="brandMark" alt=""></span>
        <div>
          <h1>BIM 与材料工作台</h1>
          <p>{{currentProjectName??'选择项目'}}<template v-if="currentAreaName"> · {{currentAreaName}}</template>
            <template v-if="model"> · {{model.modelCode}} V{{model.version}}</template>
            <span v-if="release" class="dash-release" :class="{'dash-history':release.status==='SUPERSEDED'}">{{release.status==='PUBLISHED'?'现行发布':'历史发布'}} V{{release.version}}</span>
          </p>
        </div>
      </div>
      <div class="workbench-header-actions">
        <button class="dash-button" type="button" @click="workbenchScopeOpen=true">范围与版本</button>
        <button class="dash-button" type="button" @click="toggleFull">{{fullscreen?'退出全屏':'全屏展示'}}</button>
      </div>
    </header>
    <header v-else class="overview-header">
      <div class="overview-identity">
        <RouterLink class="dash-button overview-exit" :to="{name:'workspace',query:context}" aria-label="返回工作台">
          <UiIcon name="arrow" :size="16"/> <span>工作台</span>
        </RouterLink>
        <div class="overview-brand">
          <span class="screen-project-badge"><img :src="brandMark" alt=""></span>
          <span>幕墙深化设计管理平台</span>
        </div>
      </div>
      <h1>项目数字驾驶舱</h1>
      <div class="overview-header-actions">
        <span class="dash-updated"><i v-if="refreshed" class="project-data-dot"></i>{{refreshed?'更新于 '+refreshed:'等待读取'}}</span>
        <button type="button" class="dash-button" @click="toggleFull"><UiIcon name="panel" :size="17"/>{{fullscreen?'退出全屏':'全屏展示'}}</button>
      </div>
    </header>
    <div v-if="reportError" class="dash-notice" role="alert">{{reportError}}</div>
    <div v-if="!workbench" class="overview-project-bar">
      <button type="button" class="overview-scope" aria-haspopup="dialog" @click="workbenchScopeOpen=true">
        <span><small>当前项目</small><b>{{currentProjectName??'选择项目'}}</b></span>
        <span><small>{{campusOpen?'范围':'区域'}}</small><b>{{campusOpen?(sitePlan?.plan?.title??'小区总览'):currentAreaName??'—'}}</b></span>
        <span v-if="!campusOpen"><small>发布成果</small><b v-if="release" :title="release.title">{{release.title}} · V{{release.version}} <em :class="{'overview-historical':release.status==='SUPERSEDED'}">{{release.status==='PUBLISHED'?'现行':'历史'}}</em></b><b v-else>—</b></span>
        <span><small>统计日</small><b>{{onDate}}</b></span>
        <UiIcon name="down" :size="16"/>
      </button>
      <div class="overview-links">
        <button v-if="sitePlan?.plan && !campusOpen" type="button" class="dash-button" @click="backToPlan">返回总平面</button>
        <button v-else-if="!sitePlan?.plan && multiBuilding" type="button" class="dash-button" @click="campusView=campusOpen?'building':'campus'">{{campusOpen?'楼栋详情':'返回小区总览'}}</button>
        <button type="button" class="dash-button overview-portfolio" aria-haspopup="dialog" @click="openCompany">公司项目总览</button>
        <button class="dash-button" type="button" :aria-haspopup="drill?.groups.length?undefined:'dialog'" @click="openCockpitBusiness"><UiIcon name="workflow" :size="16"/>业务详情</button>
        <details ref="topicMenu" class="overview-topics" @focusout="blurTopicMenu" @keydown.esc="topicMenu?.removeAttribute('open')">
          <summary class="dash-button"><UiIcon name="foundation" :size="16"/>专题<UiIcon name="down" :size="14"/></summary>
          <div class="overview-topic-list">
            <button type="button" :disabled="!area" @click="contextualVideo"><UiIcon name="eye" :size="16"/>视频巡检</button>
            <button v-for="entry in dashboardTopics.filter(item=>item.id!=='overview')" :key="entry.id" type="button" :disabled="!area" @click="changeTopic(entry.id)">
              <UiIcon :name="entry.icon" :size="16"/>{{entry.label}}
            </button>
          </div>
        </details>
      </div>
    </div>

    <DashboardCompanyDrawer :open="companyOpen" :project="project" :initial-day="onDate" :today="today" @close="companyOpen=false" @select="switchFromCompany"/>

    <RecordDialog :open="workbenchScopeOpen" title="范围与版本" :class="workbench?'workbench-scope-dialog':'overview-scope-dialog'" @close="workbenchScopeOpen=false">
      <div class="workbench-scope-form record-detail">
        <label>项目<select aria-label="项目" :value="project" :disabled="isScopeLoading" @change="selectProject(($event.target as HTMLSelectElement).value)">
          <option v-if="!dashboardProjects.length" value="">暂无项目</option><option v-for="item in dashboardProjects" :key="item.code" :value="item.code">{{item.name}}</option>
        </select></label>
        <label>区域<select aria-label="区域" :value="area" :disabled="isScopeLoading || !areas.length" @change="openArea(($event.target as HTMLSelectElement).value)">
          <option v-if="!areas.length" value="">暂无区域</option><option v-for="item in areas" :key="item.code" :value="item.code">{{item.name}} · {{item.code}}</option>
        </select></label>
        <label>发布成果<select aria-label="发布成果" :value="release?.id??''" :disabled="loading || !data?.releases.length" @change="changeRelease(($event.target as HTMLSelectElement).value)">
          <option v-if="!data?.releases.length" value="">暂无发布成果</option>
          <option v-for="item in data?.releases" :key="item.id" :value="item.id">{{item.title}} · V{{item.version}}（{{item.status==='PUBLISHED'?'现行':'历史'}}）</option>
        </select></label>
        <label v-if="!workbench">进度统计日期<input aria-label="进度统计日期" :value="date" type="date" :max="today" @change="changeDay(($event.target as HTMLInputElement).value)"></label>
        <label v-else>模型版本<select aria-label="模型版本" :value="modelId" :disabled="!release?.models.length" @change="chooseModel(($event.target as HTMLSelectElement).value)">
          <option v-if="!release?.models.length" value="">未引用 BIM 模型</option>
          <option v-for="item in release?.models" :key="item.id" :value="item.id">{{item.name}} · {{item.modelCode}} V{{item.version}}</option>
        </select></label>
        <div class="actions">
          <button class="button compact" type="button" :disabled="loading || !base" @click="refresh">刷新数据</button>
          <button class="button primary compact" type="button" @click="workbenchScopeOpen=false">完成</button>
        </div>
      </div>
    </RecordDialog>

    <DashboardResizeTile v-if="!workbench && sitePlan?.plan" v-show="campusOpen" class="cockpit-campus-stage" tile="总平面" :scope="project" :default-width="12" :default-height="624" :reset="resetLayout" fluid>
      <DashboardSitePlan :key="project" :plan="sitePlan.plan" :may-edit="Boolean(sitePlan.mayEdit)"
        :project="project" :summary="projectSummary" :day="onDate" :active="campusOpen" :drill="drillShown?drill:undefined" @enter="openPlanBuilding" @risk="selectCampusRisk" @area="openAuxiliary" @updated="sitePlan=$event" />
    </DashboardResizeTile>
    <DashboardCampus v-if="!workbench && !sitePlan?.plan && multiBuilding && projectSummary" v-show="campusOpen" :key="project" :data="projectSummary" :day="onDate" :area="area" :active="campusOpen" @enter="enterCampusBuilding" @risk="selectCampusRisk" />
    <div v-if="planError && !workbench" class="dash-notice" role="alert">总平面暂时无法加载。 <button class="dash-button" @click="refresh">重试</button></div>
    <div v-if="planLanding" class="dash-notice" role="status">正在读取总平面配置…</div>
    <div v-if="!workbench && !campusOpen && !planLanding && (previewOnlyOptions.length || chosenPlanBuilding && new Set(chosenPlanBuilding.bindings.map(row=>row.area)).size>1)" class="dash-card overview-model-switch">
      <label v-if="chosenPlanBuilding && new Set(chosenPlanBuilding.bindings.map(row=>row.area)).size>1">楼栋区域
        <select :value="area" aria-label="楼栋区域" @change="openPlanBuilding(chosenPlanBuilding,($event.target as HTMLSelectElement).value)">
          <option v-for="code in [...new Set(chosenPlanBuilding.bindings.map(row=>row.area))]" :key="code" :value="code">{{areas.find(row=>row.code===code)?.name??code}}</option>
        </select>
      </label>
      <label v-if="previewOnlyOptions.length">模型版本与状态
        <select :value="activePreview?.id??''" aria-label="模型版本与状态" @change="previewId=($event.target as HTMLSelectElement).value">
          <option v-if="release" value="">{{release.status==='PUBLISHED'?'现行发布':'历史发布'}} · {{release.title}} V{{release.version}}</option>
          <option v-for="row in previewOnlyOptions" :key="row.id" :value="row.id">{{row.name}} · V{{row.version}} · {{previewStatus(row)}}</option>
        </select>
      </label>
    </div>
    <DashboardResizeTile v-if="!workbench && !campusOpen && !planLanding && activePreview && modelsPath" class="cockpit-preview-stage" tile="BIM 三维" :scope="project" :default-width="12" :default-height="624" :reset="resetLayout" fluid>
      <DashboardBimPreview :key="activePreview.id" :entry="activePreview" :models-path="modelsPath"
      :office="release" :monitor-colors="monitored" :monitor-target="previewMonitorTarget" @components="previewMonitorParts=$event" :metrics="{progress:progressTotals ? amount(progressTotals.plan)+' / '+amount(progressTotals.actual)+' '+progressUnit : '—',
      overdue:data?.tasks?taskCounts.late:null,issues:data?.issues?unresolved.length:null,materials:materials?alerts.length:null}" @official="previewId=''"/>
    </DashboardResizeTile>
    <div v-if="!campusOpen && !planLanding && (scopeError || error)" class="dash-notice" role="alert">{{scopeError || error}} <button class="dash-button" @click="scopeError ? loadScope() : refresh()">重试</button></div>
    <div v-else-if="!campusOpen && !planLanding && (isScopeLoading || loading || previewLoading) && !release && !activePreview" class="dash-notice" role="status">正在读取发布成果与施工数据…</div>
    <div v-else-if="!campusOpen && !planLanding && !release && !activePreview" class="dash-notice">{{previewError || (area?'这个区域暂无可查看的 BIM 预览。正式施工数据待发布。':'当前项目暂无有权查看大屏的区域。')}}</div>

    <template v-if="!campusOpen && !planLanding && (workbench || !activePreview) && release && !error">
      <div v-if="!workbench" class="overview-kpis">
        <button class="overview-kpi" type="button" @click="business='progress'">
          <UiIcon name="pulse" :size="22"/><span><small>计划／实际进度</small>
            <strong><template v-if="progressTotals">{{amount(progressTotals.plan)}} <i>/</i> {{amount(progressTotals.actual)}} <em>{{progressUnit}}</em></template><template v-else>—</template></strong>
            <small>{{progressTotals?progressContext:'暂无可计算的进度基线'}}</small>
          </span>
        </button>
        <button class="overview-kpi" type="button" :class="{'overview-warning':progressTotals && progressTotals.actual<progressTotals.plan}" @click="business='progress'">
          <UiIcon name="zone" :size="22"/><span><small>进度偏差</small>
            <strong><template v-if="progressTotals">{{progressTotals.actual>progressTotals.plan?'+':''}}{{amount(progressTotals.actual-progressTotals.plan)}} <em>{{progressUnit}}</em></template><template v-else>—</template></strong>
            <small>截至统计日 · 已生效实际减计划</small>
          </span>
        </button>
        <button class="overview-kpi" type="button" :class="{'overview-warning':taskCounts.late}" :aria-pressed="riskFilter==='jobs'" :disabled="!data?.tasks" @click="filterRisks('jobs')">
          <UiIcon name="clock" :size="22"/><span><small>逾期施工任务</small><strong>{{data?.tasks?taskCounts.late:'—'}} <em>项</em></strong><small>计划已过期且尚未完成</small></span>
        </button>
        <button class="overview-kpi" type="button" :class="{'overview-warning':unresolved.length}" :aria-pressed="riskFilter==='issues'" :disabled="!data?.issues" @click="filterRisks('issues')">
          <UiIcon name="alert" :size="22"/><span><small>未关闭现场问题</small><strong>{{data?.issues?unresolved.length:'—'}} <em>条</em></strong><small>所选发布版 · 当前台账状态</small></span>
        </button>
      </div>

      <div :class="workbench?'dash-workspace screen-stage-grid cockpit-workbench-open':'overview-grid'">
        <aside v-if="!workbench" class="overview-progress" :class="{'overview-trend-folded':folded.trend}" aria-label="施工进度">
          <DashboardResizeTile tile="正式计划与实际趋势" :scope="project" :default-width="12" :default-height="290" :reset="resetLayout" fluid>
          <section class="dash-card overview-trend">
            <header><h2><UiIcon name="pulse" :size="17"/>{{trendView==='design'?'深化设计进度':'计划与实际趋势'}}</h2><div class="overview-fold-tools"><span v-if="!folded.trend" class="dash-muted">{{trendView==='design'?'近 4 周':'近 5 日'}}</span><button class="overview-fold" type="button" :aria-expanded="!folded.trend" :aria-label="(folded.trend?'展开':'收起')+'计划与实际趋势'" @click="folded.trend=!folded.trend"><UiIcon name="down" :size="17"/></button></div></header>
            <p v-if="folded.trend" class="overview-fold-summary">
              <template v-if="trendView==='design'&&designTasks">累计到期 <b>{{designTrend.planned.at(-1)}}</b> · 已过审 <b>{{designTrend.actual.at(-1)}} 项</b></template>
              <template v-else-if="progressTotals">计划 <b>{{amount(progressTotals.plan)}}</b> · 实际 <b>{{amount(progressTotals.actual)}} {{progressUnit}}</b></template>
              <template v-else>暂无可见进度</template>
            </p>
            <div v-show="!folded.trend" class="overview-panel-body">
              <div v-if="canDesign" class="dash-tabs cockpit-trend-tabs" role="group" aria-label="进度统计类型">
                <button type="button" :aria-pressed="trendView==='construction'" @click="trendView='construction'">施工进度</button>
                <button type="button" :aria-pressed="trendView==='design'" @click="trendView='design'">深化设计</button>
              </div>
              <template v-if="trendView==='design'">
                <p v-if="!designTasks?.length" class="dash-muted">{{designTasks?'当前区域暂无设计任务。':'暂无可读取的设计任务。'}}</p>
                <DashboardTrend v-else :labels="designTrend.dates.map(day=>day.slice(5))" :series="[
                  {name:'累计到期',values:designTrend.planned,color:stageColors.blue},
                  {name:'累计已过审',values:designTrend.actual,color:stageColors.mint},
                ]" unit="项" @choose="changeDay(designTrend.dates[$event])"/>
              </template>
              <template v-else>
              <p class="dash-muted">{{progressTotals?progressContext:'当前范围暂无可见计划与实际进度。'}}</p>
              <DashboardTrend v-if="progressTotals" :labels="trendDays.map(day=>day.slice(5))" :series="[
                {name:'计划应完',values:progressTrend.map(row=>row.plan),color:stageColors.blue},
                {name:'实际完成',values:progressTrend.map(row=>row.actual),color:stageColors.mint},
              ]" :unit="progressUnit" @choose="changeDay(trendDays[$event])"/>
              </template>
            </div>
            <button v-show="!folded.trend" type="button" class="overview-panel-link dash-text-button" @click="tasksFilter='all';openBusiness(trendView==='design'?'approvals':'progress')">{{trendView==='design'?'查看设计任务':'查看排程与工程量'}} <UiIcon name="chevron" :size="14"/></button>
          </section>
          </DashboardResizeTile>
          <DashboardResizeTile tile="正式楼层 / 区域进度" :scope="project" :default-width="12" :default-height="250" :reset="resetLayout" fluid>
          <DashboardPlanning :day="onDate"  :tasks="data?.tasks?datedTasks:null" :floors="availableFloors" :selected-floor="floorId" :model="modelId" :parts="modelParts"
              :panels="['floor']" :floor-collapsed="folded.floors" @floor-toggle="folded.floors=!folded.floors" @floor="locateFloor"/>
          </DashboardResizeTile>
          <DashboardResizeTile v-if="data?.tasks" tile="正式施工任务状态" :scope="project" :default-width="12" :default-height="194" :reset="resetLayout" fluid>
          <section class="dash-card cockpit-task-status">
            <header><h2><UiIcon name="construction" :size="17"/>施工任务状态</h2><button type="button" class="dash-text-button" @click="tasksFilter='all';openBusiness('progress')">施工台账 ↗</button></header>
            <div class="overview-panel-body"><DashboardStageRing :items="taskRings" label="施工任务"/></div>
            <button v-if="canMaterial" type="button" class="overview-panel-link dash-text-button" @click="openBusiness('materials')">物料对账<template v-if="materialRows"> · {{alerts.length}} 项异常</template><UiIcon name="chevron" :size="14"/></button>
          </section>
          </DashboardResizeTile>
          <section v-else-if="canMaterial" class="dash-card cockpit-task-status">
            <header><h2><UiIcon name="materials" :size="17"/>发布版物料</h2></header>
            <button type="button" class="overview-panel-link dash-text-button" @click="openBusiness('materials')">物料对账<template v-if="materialRows"> · {{alerts.length}} 项异常</template><UiIcon name="chevron" :size="14"/></button>
          </section>
        </aside>
        <div class="screen-center" :class="{'overview-center':!workbench}">
          <section class="dash-model screen-model-panel" :class="workbench?'workbench-model-panel':'dash-card overview-stage'" :aria-label="workbench?undefined:'BIM 模型'">
            <div v-if="!workbench" class="cockpit-model-heading">
              <div class="cockpit-model-title"><UiIcon name="bim" :size="21"/>
                <div><h2>BIM 三维模型</h2>
                  <p>{{currentProjectName??project}} · {{currentAreaName??area}}</p>
                </div>
              </div>
              <span v-if="model" class="cockpit-model-revision">{{model.modelCode}} V{{model.version}}<template v-if="availableFloors.length"> · {{availableFloors.length}} 层</template></span>
              <button v-if="!mediaView&&model" type="button" class="dash-button cockpit-workbench-link" aria-label="BIM 协同工作台" @click="showWorkbench(true)"><UiIcon name="foundation" :size="16"/>BIM 协同工作台</button>
            </div>
            <div v-if="!workbench" class="overview-toolbar">
              <div v-if="!mediaView" role="group" aria-label="模型显示模式">
                <button type="button" class="dash-button" :aria-pressed="mode==='model'&&bimView==='model'" @click="changeOverlay('model')"><UiIcon name="bim" :size="16"/>模型总览</button>
                <button type="button" class="dash-button" :aria-pressed="mode==='tasks'" :disabled="!data?.tasks" @click="changeOverlay('tasks')">进度着色</button>
                <button type="button" class="dash-button" :aria-pressed="mode==='issues'" :disabled="!data?.issues" @click="changeOverlay('issues')">问题定位</button>
              </div>
              <button v-else class="dash-button" type="button" @click="mediaView=false">返回模型</button>
              <select v-if="!mediaView" class="overview-floor-select" aria-label="楼层定位" :value="availableFloors.some(row=>row.id===floorId)?floorId:''"
                :disabled="!availableFloors.length" @change="locateFloor(($event.target as HTMLSelectElement).value)">
                <option value="">整栋／概览</option><option v-for="level in [...availableFloors].reverse()" :key="level.id" :value="level.id">{{level.name}}</option>
              </select>
              <div v-if="!mediaView&&availableFloors.length" class="cockpit-lens" role="group" aria-label="模型查看方式">
                <button v-for="view in cockpitModelModes" :key="view.id" type="button" class="dash-button"
                  :aria-pressed="bimView===view.id" @click="changeCockpitModelView(view.id)">{{view.label}}</button>
              </div>
              <span class="overview-toolbar-spacer"></span>
              <button v-if="!mediaView && model?.hasPreview" type="button" class="dash-button" :aria-expanded="visualToolsOpen" aria-controls="dashboard-model-tools" @click="visualToolsOpen=!visualToolsOpen">
                <UiIcon name="system" :size="16"/>工具
              </button>
            </div>
          <DashboardMedia v-if="mediaView && support" :project="project" :area="area" :release="release.id" :day="onDate"
            :model="modelId" :part="selection" :floor="floorId" :floors="availableFloors" :event-at="eventAt" :channel="focusedChannel" :data="support"
            :attachable="attachableIssues" :issue-id="activeIssueId"
            @locate="focusCoverage" @channel="focusedChannel=$event" @changed="refresh" />
          <p v-else-if="mediaView" class="dash-model-state">正在读取本地模拟通道与现场附件…</p>

            <div v-show="!mediaView" :class="{'overview-model-surface':!workbench,'area-risk-highlight':!workbench&&focusedRisk&&!focusedRisk.part}">
              <p v-if="modelError" class="dash-muted" role="alert">{{modelError}}</p>
              <component :is="workbench?DashboardModelWorkbench:'div'" v-bind="workbenchProps" :class="{'overview-viewer':!workbench}" @floor="browseWorkbenchFloor" @locate="locatePart(modelId,$event)" @inspect="inspectPartLevel" @clear="clearPart">
                <ConstructionModel v-if="model && modelsPath" ref="modelViewer" :key="model.id" :model="model" :resource="modelsPath+'/'+model.id+'/ifc-preview'" :components="modelParts"
                  :initial-floor="initialFloor" :initial-camera="initialCamera" :initial-mode="initialMode" :floor-target="floorTarget" :colors="modelColors" :selection="selection" :locate="locate"
                  :compact="workbench" :presentation="!workbench" :tools-open="visualToolsOpen" :fullscreen="fullscreen"
                  @fullscreen="toggleFull" @select="workbench?selectPart($event):selectModelPart($event)" @floor="(codes,id)=>{floorCodes=codes;floorId=id;}" @floors="availableFloors=$event" @view="bimView=$event">
                  <template #view-options>
                    <label v-if="workbench">着色方式<select v-model="workbenchOverlay">
                      <option value="model">模型原色</option><option v-if="data?.tasks" value="tasks">任务进度</option><option v-if="data?.issues" value="issues">现场问题</option>
                    </select></label>
                    <template v-else>
                      <label>专业／模型<select aria-label="专业与模型" :value="modelId" @change="chooseModel(($event.target as HTMLSelectElement).value)">
                        <option v-for="item in release.models" :key="item.id" :value="item.id">{{item.discipline??'未标注专业'}} · {{item.modelCode}} V{{item.version}}</option>
                      </select></label>
                      <button type="button" class="dash-button" @click="visualToolsOpen=false;business='version'">IFC 构件分类</button>
                    </template>
                  </template>
                </ConstructionModel>
                <p v-else class="dash-model-state">此成果未引用 BIM 模型。</p>
              </component>
              <div v-if="!workbench && model && floorId" class="overview-canvas-label">
                <i></i><span>{{modelScopeLabel}}</span><span v-if="monitored?.size && topic==='overview'" class="overview-location">专题模拟着色</span><span v-if="focusedRisk && !focusedRisk.part" class="overview-location">区域风险 · {{currentAreaName??area}}</span>
              </div>
              <div v-if="!workbench && mode!=='model' && !monitored && model" class="dash-legend overview-model-legend">
                <template v-for="(item,key) in toneInfo" :key="key"><span v-if="(mode==='issues')===(key==='issue')"><i :style="{background:item.color}"></i>{{item.name}}</span></template>
              </div>
            </div>
            <div v-if="!mediaView" class="dash-model-footer" :class="workbench?'workbench-links':'overview-model-meta'">
              <span v-if="model && !workbench">{{model.modelCode}} V{{model.version}} · {{model.componentCount.toLocaleString('zh-CN')}} 个模型构件</span>
              <span v-if="!workbench && data?.tasks">{{assignedComponents.toLocaleString('zh-CN')}} 个构件关联施工任务</span>
              <a v-if="release.drawingName" :href="'/api/v1/design/'+base+'/submissions/'+release.id+'/drawing'">发布图纸 ↗</a>
              <RouterLink v-if="workbench" :to="permitted('design.read',project,area,'workflow/release')?{path:'/modules/workflow/release',query:releaseQuery}:{path:'/modules/construction/model',query:releaseQuery}">发布成果 ↗</RouterLink>
              <button v-else type="button" class="dash-text-button" @click="business='version'">版本详情 <UiIcon name="chevron" :size="14"/></button>
            </div>
          </section>
        <section v-if="!workbench" class="dash-card overview-milestones">
          <header><h2>项目关键里程碑</h2><div class="overview-fold-tools"><span v-if="!folded.milestones" class="dash-muted">当前范围</span><button class="overview-fold" type="button" :aria-expanded="!folded.milestones" :aria-label="(folded.milestones?'展开':'收起')+'项目关键里程碑'" @click="folded.milestones=!folded.milestones"><UiIcon name="down" :size="17"/></button></div></header>
          <p v-if="folded.milestones" class="overview-fold-summary">
            <template v-if="milestones.length"><b>{{milestones.length}}</b> 个节点 · 最后节点 {{milestones.at(-1)?.label}}</template>
            <template v-else>暂无可见里程碑</template>
          </p>
          <ol v-if="milestones.length" v-show="!folded.milestones" class="overview-timeline">
            <li v-for="step in milestones" :key="step.label">
              <span class="overview-milestone-dot"></span>
              <strong>{{step.label}}</strong><small>{{step.date?step.date.slice(5)+' · '+step.note:step.note}}</small>
            </li>
          </ol>
          <p v-else-if="!folded.milestones" class="dash-muted">截至统计日暂无可见里程碑。</p>
        </section>

        </div>

        <aside v-if="!workbench" class="overview-right">
          <section v-if="part" class="dash-card overview-part">
            <header><h2><UiIcon name="bim" :size="17"/>构件详情</h2><button type="button" class="dash-text-button" aria-label="关闭构件详情" @click="clearPart">返回风险</button></header>
            <div class="overview-panel-body overview-scroll">
              <h3>{{part.name}}</h3>
              <p class="dash-muted">{{part.code}} · {{part.ifcType??'未标注 IFC 类型'}}</p>
              <p class="dash-muted">{{currentAreaName??area}}<template v-if="partLevel"> · {{partLevel.name}}</template></p>
              <div v-if="focusedRisk" class="overview-risk-note">
                <b>{{focusedRisk.type}} · {{focusedRisk.title}}</b>
                <RouterLink v-if="focusedRisk.to" :to="focusedRisk.to">打开原单 ↗</RouterLink>
              </div>
              <h4>关联任务进度</h4>
              <ul v-if="partProgress.length" class="overview-list">
                <li v-for="row in partProgress" :key="row.label"><span>{{row.label}}</span><strong>{{amount(row.plan)}} / {{amount(row.actual)}}</strong><small>计划／实际</small></li>
              </ul>
              <p v-else class="dash-muted">该构件没有可见的施工任务进度。</p>
              <ul v-if="partTasks.length" class="dash-records">
                <li v-for="task in partTasks" :key="task.id"><button type="button" @click="openTask(task)"><strong>{{task.title}}</strong><em>{{toneInfo[taskTone(task,onDate)].name}}</em></button></li>
              </ul>
              <h4>关联问题</h4>
              <ul v-if="partIssues.length" class="dash-records"><li v-for="issue in partIssues" :key="issue.id"><RouterLink :to="{path:'/modules/construction/issues',query:{...releaseQuery,issue:issue.id}}"><strong>{{issue.title}}</strong><em>{{issueStatus[issue.status]??issue.status}}</em></RouterLink></li></ul>
              <p v-else class="dash-muted">暂无可见关联问题。</p>
              <div class="overview-part-links">
                <button v-if="partLevel" type="button" class="dash-text-button" @click="inspectPartLevel('interior')">进入楼层内部</button>
                <button v-if="activeIssue && support" type="button" class="dash-text-button" @click="contextualVideo">查看相关视频</button>
                <button type="button" class="dash-text-button" @click="showWorkbench(true)">在工作台查看材料</button>
                <RouterLink v-if="canBimDetails" :to="{path:'/modules/bim/viewer',query:{...releaseQuery,model:modelId,part:part.code}}">BIM 属性与工程量 ↗</RouterLink>
              </div>
            </div>
          </section>
          <section v-else class="dash-card overview-risks">
            <header><h2><UiIcon name="alert" :size="17"/>风险与待办</h2><div class="overview-fold-tools"><span v-if="!folded.risks" class="dash-muted">{{risks.length}} 项</span><button class="overview-fold" type="button" :aria-expanded="!folded.risks" :aria-label="(folded.risks?'展开':'收起')+'风险与待办'" @click="folded.risks=!folded.risks"><UiIcon name="down" :size="17"/></button></div></header>
            <p v-if="folded.risks" class="overview-fold-summary"><b>{{risks.length}}</b> 项可见风险<template v-if="risks.length"> · 逾期 {{taskCounts.late}} · 未关闭问题 {{unresolved.length}}</template></p>
            <div v-show="!folded.risks" class="overview-panel-body overview-scroll">
              <dl v-if="riskFilter==='all'&&riskBreakdown.length" class="overview-risk-breakdown" aria-label="风险分类汇总">
                <div v-for="item in riskBreakdown" :key="item.kind"><dt>{{item.label}}</dt><dd>{{item.count}}</dd></div>
              </dl>
              <div v-if="riskFilter!=='all'" class="overview-risk-filter"><span>{{riskFilter==='jobs'?'逾期施工任务':'未关闭现场问题'}}</span><button type="button" class="dash-text-button" @click="riskFilter='all'">清除筛选</button></div>
              <ul v-if="primaryRisks.length" class="overview-risk-list">
                <li v-for="row in primaryRisks" :key="row.id">
                  <button type="button" :title="row.title" :aria-pressed="focusedRisk?.id===row.id" @click="locateRisk(row)">
                    <span><em>{{row.type}}</em><small v-if="row.when">{{dateKey(row.when).slice(5)}}</small>
                      <strong>{{row.title}}</strong><span class="overview-risk-caption">{{row.detail}}</span>
                    </span><UiIcon name="chevron" :size="15"/>
                  </button>
                </li>
              </ul>
              <p v-else class="dash-muted">当前可见范围暂无{{riskFilter==='jobs'?'逾期任务':riskFilter==='issues'?'未关闭问题':'风险记录'}}。</p>
              <div v-if="focusedRisk" class="overview-risk-note">
                <h3>{{focusedRisk.title}}</h3><p>{{focusedRisk.detail}}</p><p>{{focusedRisk.part?'正在定位构件':'已标记关联区域 · '+(currentAreaName??area)}}</p>
                <RouterLink v-if="focusedRisk.to" :to="focusedRisk.to">打开原单 ↗</RouterLink>
                <button v-if="activeIssue && support" type="button" class="dash-text-button" @click="contextualVideo">查看相关视频</button>
              </div>
            </div>
            <button v-if="risks.length" v-show="!folded.risks" type="button" class="overview-panel-link dash-text-button" @click="openBusiness('risks')">查看全部风险 <UiIcon name="chevron" :size="14"/></button>
          </section>
          <DashboardCoordination :day="onDate" :project="project" :area="area" :release="release.id"
            :design="canDesign?designTasks:undefined" :activities="recordsToday" :stocks="stageStock" :can-clash="canActivity"/>
        </aside>
      </div>
    </template>
    <section v-if="!workbench && !planLanding" class="cockpit-analysis" aria-labelledby="cockpit-analysis-title">
      <div class="cockpit-section-bar">
        <div>
          <h2 id="cockpit-analysis-title">{{restoredMode || drillShown?'进度分析':'大屏布局'}}</h2>
          <p v-if="drillError && project==='BYJC-01'" role="alert">{{drillError}}</p>
          <p v-else-if="drillShown">业务概况含本地项目样本</p>
        </div>
        <button type="button" class="dash-button" @click="resetLayout++">恢复默认尺寸</button>
      </div>
      <DashboardRestoredPanels v-if="restoredMode || (!workbench && drillShown)" :project="project" :reset="resetLayout" :area="demoScope"
        :day="onDate" :is-drill="drillShown" :data="drill" :areas="projectSummary?.areas"
        :live-trend="restoredTrend" :live-unit="campusOpen?'项 · 计划任务':progressUnit" :live-floors="restoredFloors" :task-items="restoredTasks"
        @date="changeDay" @area="openRestoredArea" @floor="locateFloor"/>
    </section>
    <DashboardBusinessOverview v-if="!workbench && drill?.groups.length" :source="drill" :area="demoScope" :project="project"
      :reset="resetLayout" @ledger="openBusiness(release?'progress':'project')" />
    <RecordDialog :open="Boolean(business)" title="业务详情" class="overview-business-dialog" @close="business=undefined;companyRisk=undefined">
      <div class="overview-dialog-inner">
        <nav class="overview-business-nav dash-tabs" aria-label="业务切换">
          <button v-for="view in businessViews" :key="view.id" type="button"  :disabled="view.id!=='project' && !release && !(view.id==='risks' && companyRisk)" :aria-pressed="view.id===business" @click="openBusiness(view.id)">
            <UiIcon :name="view.icon" :size="15"/>{{view.label}}
          </button>
        </nav>
        <p v-if="supportError" class="dash-muted" role="alert">{{supportError}}</p>
        <div v-if="business==='project'">
          <button class="dash-button overview-summary-link" type="button" @click="openCompany">打开公司项目总览</button>
          <DashboardProjectSummary v-if="projectSummary" :data="projectSummary" :selected="area" :risk="riskOnly" @area="drillArea" @risk="riskOnly=$event"/>
          <p v-else class="dash-muted">{{summaryError||'正在读取全项目数据…'}}</p>
        </div>
        <section v-else-if="business==='risks' && companyRisk" class="dash-card">
          <header><h2>{{companyRiskLabel}}明细</h2><span class="dash-muted">{{currentProjectName??project}} · {{companyRisk.selected.areaName}}</span></header>
          <div class="overview-risk-note" aria-label="当前风险详情">
            <h3>{{companyRisk.selected.title}}</h3>
            <p>{{companyRisk.selected.type}} · {{companyRisk.selected.detail}}</p>
            <p v-if="companyRisk.selected.when">{{dateKey(companyRisk.selected.when)}}</p>
            <p v-if="!companyRisk.selected.part && !companyRisk.selected.componentId">关联范围 · {{companyRisk.selected.areaName}}</p>
          </div>
          <ul class="overview-table-list company-drill-list">
            <li v-for="row in companyRisk.rows" :key="row.id" :aria-current="companyRisk.selected.id===row.id?'true':undefined">
              <div><b>{{row.title}}</b><p class="dash-muted">{{row.type}} · {{row.detail}}</p></div>
              <div>
                <button v-if="row.id!==companyRisk.selected.id" type="button" class="dash-button" @click="companyRisk={...companyRisk,selected:row}">查看详情</button>
                <button v-if="portfolioRiskPart(row)" type="button" class="dash-button" @click="locateCompanyRisk(row)">定位构件</button>
                <RouterLink v-if="row.to" :to="row.to">打开原单 ↗</RouterLink>
              </div>
            </li>
          </ul>
        </section>
        <template v-else-if="release">
          <div v-if="business==='progress'" class="overview-dialog-stack">
          <section class="dash-card dash-schedule">
            <header><h2>施工排程</h2><RouterLink v-if="canTasks" :to="{path:'/modules/construction/tasks',query:{...releaseQuery,day:onDate,overdue:tasksFilter==='late'?'1':undefined}}">任务台账 ↗</RouterLink></header>
            <template v-if="data?.tasks?.length">
              <DashboardStageRing label="施工任务" :items="taskRings"/>
              <div v-if="taskCounts.scheduled" class="dash-compare">
                <div><span>计划应完</span><progress :value="taskCounts.due" :max="taskCounts.scheduled"></progress><strong>{{taskCounts.due}} 项</strong></div>
                <div><span>实际完成</span><progress :value="taskCounts.done" :max="taskCounts.scheduled"></progress><strong>{{taskCounts.done}} 项</strong></div>
                <p>偏差 {{taskCounts.ratio>0?'+':''}}{{taskCounts.ratio}} 个百分点</p>
              </div>
              <p v-else class="dash-muted">暂无计划日期，完成数量可在任务明细中查看。</p>
              <div class="dash-task-filters">
                <label>任务筛选<select aria-label="任务筛选" v-model="tasksFilter"><option value="all">全部任务</option><option value="late">逾期</option><option value="done">已完成</option><option v-if="part" value="part">当前构件</option></select></label>
              </div>
              <ul class="dash-records">
                <li v-for="task in shownTasks" :key="task.id"><button @click="openSchedule(task)">
                  <span><strong>{{task.title}}</strong><small>{{task.assignee}} · {{task.dueDate?.slice(0,10)??'未定日期'}} · {{task.components.length}} 个构件</small></span>
                  <em :style="{color:toneInfo[taskTone(task,onDate)].color}">{{toneInfo[taskTone(task,onDate)].name}}</em>
                </button></li>
              </ul>
              <p v-if="!shownTasks.length" class="dash-muted">当前筛选没有任务。</p>
              <button v-if="allTasks.length>5" class="dash-text-button" @click="showAllTasks=!showAllTasks">{{showAllTasks?'折叠任务':'展开任务'}}</button>
            </template>
            <p v-else class="dash-muted">{{data?.tasks?'该发布成果暂无施工任务。':'施工任务需要对应的查看权限。'}}</p>
          </section>
      <DashboardWorkPlans v-if="support && (canTasks || canProgress)" :key="release.id" :project="project" :area="area"
        :release="release.id" :current="release.status==='PUBLISHED'" :day="onDate" :today="today"
        :work="support.work" :tasks="allTasks" @changed="refresh" @day="changeDay" />

          </div>
          <section v-else-if="business==='risks'" class="dash-card">
            <header><h2>风险台账</h2><span>{{risks.length}} 项</span></header>
            <ul v-if="risks.length" class="overview-table-list">
              <li v-for="row in risks" :key="row.id">
                <div><b>{{row.title}}</b><p class="dash-muted">{{row.type}} · {{row.detail}}</p></div>
                <div><button type="button" class="dash-button" @click="locateRisk(row)">{{row.part?'定位构件':'定位区域'}}</button><RouterLink v-if="row.to" :to="row.to">打开原单 ↗</RouterLink></div>
              </li>
            </ul>
            <p v-else class="dash-muted">当前可见范围暂无风险记录。</p>
          </section>
          <div v-else-if="business==='records'" class="overview-dialog-stack">
          <section class="dash-card">
            <header><h2>施工日报</h2><RouterLink v-if="canDaily" :to="{path:'/modules/construction/daily',query:releaseQuery}">全部 ↗</RouterLink></header>
            <ul v-if="canDaily && diaryRows.length" class="dash-records">
              <li v-for="row in diaryRows.slice(0,3)" :key="row.id">
                <RouterLink :to="{path:'/modules/construction/daily',query:{...releaseQuery,record:row.id}}"><strong>{{row.data.completed??row.title}}</strong></RouterLink>
                <small>{{row.data.date??dateKey(row.createdAt)}} · {{reviewStatus[row.status]??row.status}}</small>
              </li>
            </ul>
            <p v-else class="dash-muted">{{canDaily&&siteRecords?'截至统计日暂无日报。':'日报暂不可读取。'}}</p>
          </section>
          <section class="dash-card">
            <header><h2>记录与复核</h2><RouterLink v-if="canActivity" :to="{path:'/modules/construction/activity',query:releaseQuery}">全部 ↗</RouterLink></header>
            <DashboardStageRing v-if="canActivity && siteRecords" label="施工记录" :items="reviewRings"/>
            <ul v-if="canActivity&&reviewRows.length" class="dash-records">
              <li v-for="row in reviewRows.slice(0,2)" :key="row.id">
                <RouterLink :to="{path:'/modules/construction/activity',query:{...releaseQuery,record:row.id}}"><strong>{{row.title}}</strong></RouterLink>
                <small>{{row.serialNo??'—'}} · {{reviewStatus[row.status]??row.status}}</small>
              </li>
            </ul>
            <p v-else class="dash-muted">{{canActivity&&siteRecords?'截至统计日暂无记录。':'复核台账暂不可读取。'}}</p>
          </section>
            <DashboardCoordination section="clash" :day="onDate" :project="project" :area="area" :release="release.id"
              :activities="canActivity?recordsToday:undefined" :can-clash="canActivity"/>
          </div>
          <div v-else-if="business==='approvals'" class="overview-dialog-stack">
          <section v-if="canDesign" class="dash-card screen-design-card">
            <header><h2>设计任务与进度</h2><RouterLink :to="{path:'/modules/workflow/tasks',query:context}">任务台账 ↗</RouterLink></header>
            <dl class="screen-mini-stats"><div><dt>区域设计任务</dt><dd>{{designTasks?.length??'—'}}</dd></div>
              <div><dt>已形成发布成果</dt><dd>{{designTasks?.filter(row=>row.submissions.some(submission=>submission.status==='PUBLISHED')).length??'—'}}</dd></div></dl>
            <ul v-if="designRecent.length" class="dash-records"><li v-for="task in designRecent" :key="task.id">
              <RouterLink :to="{path:'/modules/workflow/tasks',query:{...context,task:task.id}}"><strong>{{task.title}}</strong><em>{{taskState(task)}}</em></RouterLink>
              <small>{{task.serialNo??task.code}} · {{task.assignee??'待分派'}}</small>
            </li></ul>
            <p v-else class="dash-muted">{{designTasks?'当前区域暂无设计任务。':'设计任务暂不可读取。'}}</p>
          </section>
          <DashboardCoordination section="approval" :day="onDate" :project="project" :area="area" :release="release.id"
            :design="designTasks" :activities="canActivity?recordsToday:undefined" :stocks="stageStock" :can-clash="canActivity"/>
            <DashboardPlanning v-if="canDesign" :day="onDate" :design="designTasks" :floors="availableFloors" :selected-floor="floorId" :model="modelId" :parts="modelParts"
              :panels="['design']" @day="changeDay"/>
          </div>
          <div v-else-if="business==='materials'" class="overview-dialog-stack">
          <section v-if="canMaterial" class="dash-card screen-material-card">
            <header><h2>发布版物料</h2><RouterLink  :to="{path:'/modules/materials/overview',query:{...releaseQuery,alerts:alerts.length?'1':undefined}}">物料对账 ↗</RouterLink></header>
            <p class="dash-muted" v-if="!materials">暂无可读取的物料汇总。</p>
            <template v-else>
              <p class="dash-brand-metric">{{materials.filter(item=>item.design!==null).length}} 项确认算量 <span>{{alerts.length}} 项采购异常</span></p>
              <ul v-if="alerts.length" class="dash-records">
                <li v-for="item in alerts.slice(0,4)" :key="item.key"><RouterLink :to="{path:'/modules/materials/overview',query:{...releaseQuery,alerts:'1',materialLine:item.key}}"><strong>{{item.name}}</strong></RouterLink><small>采购 {{item.purchase}} {{item.unit}} · 设计 {{item.design??'—'}}</small></li>
              </ul>
            </template>
          </section>
          <section v-if="canStock" class="dash-card screen-stock-card">
            <header><h2>采购与物料流转</h2><RouterLink v-if="canMaterial" :to="{path:'/modules/materials/overview',query:releaseQuery}">材料对账 ↗</RouterLink></header>
            <dl v-if="stockMetrics.length" class="screen-mini-stats">
              <div v-for="item in stockMetrics" :key="item.label"><dt><RouterLink :to="{path:item.path,query:releaseQuery}">{{item.label}}</RouterLink></dt>
                <dd>{{item.effective??'—'}}<small v-if="item.waiting"> · {{item.waiting}} 待审</small></dd></div>
            </dl>
            <ul v-if="recentStock.length" class="dash-records">
              <li v-for="item in recentStock.slice(0,3)" :key="item.id">
                <RouterLink :to="{path:stockPage(item.kind),query:{...context,release:item.releaseId??undefined,record:item.id}}">
                  <strong>{{item.materialName}}</strong><em>{{stockKind[item.kind]??item.kind}}</em>
                </RouterLink>
                <small>{{item.qty}} {{item.unit}} · {{item.status==='PENDING'?'待审批':reviewStatus[item.status]??item.status}} · {{item.batchCode??item.serialNo??item.number}}</small>
              </li>
            </ul>
            <p v-else class="dash-muted">{{stockRecords?'当前版本暂无可见流转单。':'流转台账暂不可读取。'}}</p>
          </section>
            <p v-if="!canMaterial && !canStock" class="dash-muted">当前账号暂无此范围的物料台账权限。</p>
          </div>
          <div v-else-if="business==='version'" class="overview-dialog-stack">
          <section class="dash-card screen-release-card">
            <header><h2>BIM 与发布版本</h2><span class="smart-source">{{release.status==='PUBLISHED'?'现行版':'历史版'}}</span></header>
            <dl class="screen-mini-stats"><div><dt>当前查看成果</dt><dd>V{{release.version}}</dd></div>
              <div><dt>区域模型版本</dt><dd>{{libraryModels?.length??'—'}}</dd></div></dl>
            <ul class="dash-records"><li v-for="item in data?.releases.slice(0,4)" :key="item.id">
              <button type="button" :aria-pressed="item.id===release.id" @click="changeRelease(item.id)">
                <strong>{{item.title}} · V{{item.version}}</strong><em>{{item.status==='PUBLISHED'?'现行':'历史'}}</em>
              </button>
            </li></ul>
            <div v-if="libraryModels?.length" class="screen-model-library">
              <RouterLink :to="{path:'/modules/bim/models',query:releaseQuery}">项目模型库 ↗</RouterLink>
              <ul class="dash-records">
                <li v-for="entry in libraryModels.slice(0,3)" :key="entry.modelId??entry.code">
                  <RouterLink v-if="entry.modelId && permitted('bim.read',project,area,'bim/viewer')" :to="{path:'/modules/bim/viewer',query:{...releaseQuery,model:entry.modelId}}">
                    <strong>{{entry.code}} · V{{entry.version}}</strong><em>{{entry.format}}</em>
                  </RouterLink>
                  <span v-else>{{entry.code}} · V{{entry.version}}</span>
                </li>
              </ul>
            </div>
          </section>
          <section v-if="!workbench" class="dash-card dash-progress">
            <header><h2>复核进度快照</h2><RouterLink v-if="canProgress" :to="{path:'/modules/construction/progress',query:releaseQuery}">施工进度 ↗</RouterLink></header>
            <ol v-if="points.length" class="dash-timeline">
              <li v-for="point in points" :key="point.id"><span>{{dateKey(point.createdAt).slice(5)}}</span><progress :value="point.percent" max="100"></progress><strong>{{point.percent}}%</strong></li>
            </ol>
            <p v-else class="dash-muted">{{recorded?'已有生效进度快照。':'截至统计日暂无复核记录。'}}</p>
            <ul v-if="data?.pending.length" class="dash-records dash-pending"><li v-for="item in data.pending.slice(0,4)" :key="item.id">
              <RouterLink :to="{path:'/modules/construction/activity',query:{...releaseQuery,record:item.id}}"><strong>{{item.percent===null?'—':item.percent+'%'}} · 待复核</strong><small>{{item.serialNo}}</small></RouterLink>
            </li></ul>
          </section>

            <DashboardPlanning :day="onDate" :floors="availableFloors" :selected-floor="floorId" :model="modelId" :parts="modelParts" :panels="['classes']"/>
            <div class="overview-part-links">
              <a v-if="release.drawingName" :href="'/api/v1/design/'+base+'/submissions/'+release.id+'/drawing'">发布图纸 ↗</a>
              <RouterLink :to="permitted('design.read',project,area,'workflow/release')?{path:'/modules/workflow/release',query:releaseQuery}:{path:'/modules/construction/model',query:releaseQuery}">打开发布成果 ↗</RouterLink>
            </div>
          </div>
        </template>
      </div>
    </RecordDialog>

    <RecordDialog :open="videoDialog" title="视频巡检" class="overview-business-dialog cockpit-video-dialog" @close="videoDialog=false">
      <div class="overview-dialog-inner cockpit-video-inner">
        <DashboardMedia v-if="videoDialog && support" :key="project+'/'+area" :project="project" :area="area" :release="release?.id??''"
          :model="modelId || activePreview?.id || ''" :part="selection" :floor="floorId" :day="onDate" :data="support"
          :attachable="release?attachableIssues:[]" :issue-id="activeIssueId" :channel="focusedChannel" :event-at="eventAt" :floors="availableFloors"
          @locate="videoCoverage" @changed="refresh" @channel="focusedChannel=$event"/>
        <p v-else class="dash-muted">{{supportError||'正在读取模拟机位…'}}</p>
      </div>
    </RecordDialog>
    <RecordDialog :open="topic!=='overview'" :title="currentTopic?.label??'专题'" class="overview-business-dialog cockpit-topic-dialog" @close="topic='overview'">
      <div class="overview-dialog-inner overview-dialog-stack">
          <section v-if="topic==='inspection'" class="dash-card smart-inspection">
            <header><h2>现场巡检与日报</h2><span class="smart-source">系统台账</span></header>
            <p class="dash-muted">施工期读取整改和日报。交付后的运维工单接口待接入。</p>
            <ul v-if="support?.daily.length" class="dash-records">
              <li v-for="record in support.daily" :key="record.id"><RouterLink :to="{path:'/modules/construction/daily',query:{...releaseQuery,record:record.id}}">
                <span><strong>{{record.title}}</strong><small>{{record.serialNo}} · {{record.date??dateKey(record.createdAt)}}</small></span>
              </RouterLink></li>
            </ul>
            <p v-else class="dash-muted">当前发布范围暂无可见施工日报。</p>
            <button v-if="support" class="dash-button" type="button" @click="contextualVideo">查看现场证据</button>
            <section v-if="support?.inspectionDemo.length" class="smart-inspection-demo cockpit-inspections">
              <h3>模拟巡检工单</h3>
              <ul class="dash-records"><li v-for="row in support.inspectionDemo" :key="row.id"><strong>{{row.title}}</strong><small>{{row.id}} · {{row.status}}</small></li></ul>
            </section>
          </section>
        <DashboardMonitor v-else-if="topic!=='overview' && support" :topic="topic" :context="support" :components="activePreview?previewMonitorParts:modelParts" :floor-codes="activePreview?null:floorCodes" :part="selection"
          @paint="monitored=$event" @locate="showTopicPart" @video="contextualVideo"/>
        <p v-else-if="topic!=='overview'" class="dash-muted">{{supportError||'正在读取专题数据…'}}</p>
      </div>
    </RecordDialog>
    <RecordDialog :open="Boolean(activeTask)" title="施工任务与构件" @close="!binding && (activeTaskId='')">
      <div v-if="activeTask" class="record-detail dash-task-dialog">
        <h3>{{activeTask.title}}</h3>
        <p>{{activeTask.serialNo}} · {{activeTask.assignee}} · {{taskStatus[activeTask.status]}}</p>
        <p>计划完成 {{activeTask.dueDate?.slice(0,10)??'未设置'}} · {{activeTask.components.length}} 个已关联构件</p>
        <div class="actions">
          <RouterLink class="button compact" :to="{path:'/modules/construction/tasks',query:{...releaseQuery,record:activeTask.id}}">查看任务单据</RouterLink>
          <button v-if="canBind && !picker" class="button primary compact" type="button" :disabled="pendingComponents || Boolean(modelError)" @click="beginBinding">编辑关联构件</button>
        </div>
        <template v-if="!picker && activeTask.components.length">
          <ul class="dash-linked-list"><li v-for="item in activeTask.components.slice(0,30)" :key="item.componentId">
            <button class="button compact" type="button" @click="locatePart(item.component.modelVersionId,item.component.code); activeTaskId=''">{{item.component.name}} · {{item.component.code}}</button>
          </li></ul><p v-if="activeTask.components.length>30">显示前 30 个构件。</p>
        </template>
        <div v-if="picker" class="dash-binding">
          <div class="actions">
            <label>选择范围<select v-model="pickerScope"><option v-if="floorCodes" value="floor">当前楼层</option><option v-if="model" value="model">当前模型</option><option value="release">此发布成果的全部模型</option></select></label>
            <label>搜索构件<input v-model="pickerSearch" type="search" placeholder="构件名称或编码"></label>
          </div>
          <p>当前筛选 {{eligiblePicker.length}} 个，已选 {{staged.size}} 个。</p>
          <div class="actions">
            <button type="button" class="button compact" :disabled="!eligiblePicker.length" @click="toggleBindings(eligiblePicker.map(item=>item.id),true)">选择筛选结果</button>
            <button type="button" class="button compact" :disabled="!eligiblePicker.length" @click="toggleBindings(eligiblePicker.map(item=>item.id),false)">取消筛选结果</button>
          </div>
          <div class="dash-component-options">
            <label v-for="item in visibleOptions" :key="item.id"><input type="checkbox" :checked="staged.has(item.id)" @change="toggleBindings([item.id],($event.target as HTMLInputElement).checked)"><span>{{item.name}}<small>{{item.code}}</small></span></label>
          </div>
          <div v-if="eligiblePicker.length>16" class="actions">
            <button type="button" class="button compact" :disabled="pickerPage===0" @click="pickerPage--">上一页</button>
            <span>{{pickerPage+1}} / {{Math.ceil(eligiblePicker.length/16)}}</span>
            <button type="button" class="button compact" :disabled="(pickerPage+1)*16>=eligiblePicker.length" @click="pickerPage++">下一页</button>
          </div>
          <p v-if="bindingError" class="form-message" role="alert">{{bindingError}}</p>
          <div class="actions"><button type="button" class="button primary" :disabled="binding || !canBind" @click="saveBinding">{{binding?'正在保存…':'保存关联'}}</button><button type="button" :disabled="binding" class="button" @click="picker=false">取消</button></div>
        </div>
      </div>
    </RecordDialog>
  </main>
</template>
