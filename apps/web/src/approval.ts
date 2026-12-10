import type { Role, User } from './session';

export const decisions = {
  APPROVED:{label:'通过',enabled:true,required:false},
  DENIED:{label:'拒绝',enabled:true,required:true},
  REJECTED:{label:'驳回',enabled:true,required:true},
  TRANSFERRED:{label:'转交',enabled:true,required:true},
};
export type DecisionAction = keyof typeof decisions;
export type ActionRule = { label: string; enabled: boolean; required: boolean };
export type FieldMode = 'read'|'edit'|'hidden';
export type FlowField = { key:string; label:string; edit?:'text'|'percent' };
export type ApprovalStep = { name:string; role:string; roleName?:string; direct?:true; accountIds?:string[]; actions?:Partial<Record<DecisionAction,ActionRule>>;
  fields?:Record<string,FieldMode>; returnTo?:'previous'|'submitter'; roles?:string[];sign?:'any'|'all';branches?:ApprovalStep[];
  routes?:{label:string;field:'area'|'hasDrawing'|'qty'|'default';value?:string;step:ApprovalStep}[];gate?:string;frozenSign?:boolean;signerName?:string };
export type CopyStep = {name:string; role:string; direct?:true; accountIds?:string[]; after:number; fields?:Record<string,FieldMode>};
export type FlowSettings = { initiator?:{roles?:string[];accountIds?:string[]}; copies?:CopyStep[] };
export type Approval = {
  id: string; serialNo?: string | null; subjectId: string; kind: string; title: string; stage: number; revision: number; round: number;
  activeStages?:number[]; cursor?:number; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DENIED'; canDecide: boolean; payload?: { resolution?: string };
  steps: ApprovalStep[]; actions?:Record<DecisionAction,ActionRule>; returnTo?:'previous'|'submitter';
  initiator?: { id:string; name:string } | null; currentApprovers?: {id:string;name:string;position?:string}[];
  createdAt?: string; updatedAt?: string;
  events: { id?:string; actorName: string; stage: number; action: string; note: string | null; createdAt: string;
    targetName?:string | null; targetStage?:number | null }[];
};
export type InboxApproval = Pick<Approval, 'id' | 'serialNo' | 'subjectId' | 'kind' | 'title' | 'status' | 'canDecide'> & {
  stageName?: string; handled: boolean; submitted: boolean; copied?:boolean; author?: string;
  project: string; area: string; projectName: string; areaName: string; createdAt: string; updatedAt: string;
};
export type ApprovalIssue = 'missing' | 'excluded' | 'overlap' | null;
export type ApprovalCheck<T> = { ready: boolean; nodes: (ApprovalStep & {reason: ApprovalIssue; excludedCount: number;} & T)[] };
export type SubmissionReadiness = ApprovalCheck<{ candidateCount: number }> & { revision: number; startAllowed?:boolean };
export type ApprovalPerson = { id: string; name: string; username: string };
export type ApprovalSetupCheck = ApprovalCheck<{ candidates: ApprovalPerson[];branchesChecked?:{name:string;gate?:string;candidates:ApprovalPerson[];reason:ApprovalIssue;direct?:true}[] }>;
export function approvalIssueText(reason: ApprovalIssue,direct=false) {
  return reason === 'missing' ? direct?'所选账号中没有可办理人员，请调整审批人':'旧版岗位匹配未找到人员，请直接选择审批人'
    : reason === 'excluded' ? '候选账号与发起人重复'
    : reason === 'overlap' ? '与其他节点共用账号，缺少独立办理人' : '';
}
export type ApprovalSetupData = {
  accounts: User[]; roles: Role[]; projects: { code: string; name: string; areas: { code: string; name: string }[] }[];
  kinds: { key: string; name: string; steps: ApprovalStep[]; pages: string[]; permission: string; fields:FlowField[] }[];
  templates: { project: { code: string }; kind: string; revision: number; steps: ApprovalStep[]; settings?:FlowSettings | null }[];
};
export type Decision = { action: DecisionAction; note: string; caseId: string; stage: number; cursor?:number; targetId?:string; edits?:Record<string,unknown> };
export type FormValue = string|number|null|{label:string;href:string}[];
export type ApprovalField = FlowField & {mode:'read'|'edit'; value:FormValue};
export type FlowCopyView = {name:string;after:number;roleName?:string;recipients:{name:string;createdAt?:string}[];planned?:boolean};
export type ApprovalDetail = {item:Approval; fields:ApprovalField[]; actionPath?:string; transfer:ApprovalPerson[]; flowCopies?:FlowCopyView[];
  copies:{name:string;createdAt:string}[]; project:string;projectName:string;area:string;areaName:string};
export function nextApproval(item?:Approval) {
  if (!item || item.status!=='PENDING') return '';
  const step=[...new Set((item.activeStages?.length?item.activeStages:[item.stage]).map(index=>item.steps[index]?.name).filter(Boolean))].join(' / ');
  const people=[...new Set(item.currentApprovers?.map(person=>person.position || person.name) ?? [])].join('、');
  return [step,people].filter(Boolean).join(' · ');
}
export const approvalState = { PENDING: '待审批', APPROVED: '已生效', REJECTED: '已驳回', DENIED: '已拒绝' } as const;
export const actionNames:Record<string,string> = {APPROVED:'通过',REJECTED:'驳回',DENIED:'拒绝',TRANSFERRED:'转交'};
export const kindName: Record<string, string> = {
  DESIGN_TASK:'设计任务',DESIGN:'设计成果送审',PUBLISH:'成果发布申请',ORDER:'采购申请',RECEIPT:'采购验收',
  ISSUE:'领用',CONSUME:'消耗登记',RETURN:'余料退回',OTHER_RECEIPT:'其他入库',COUNT:'库存盘点',TRANSFER:'调度',
  PROGRESS:'施工进度',DAILY:'施工日报',
  RECTIFY: '整改复核', CLASH: '检测结果', SIMULATION: '施工模拟',
};
