import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { can, grants, log, type User } from './access';
import { fields } from './record-input';
import { approvalAllowed } from './role-policy';
import { optionalDesignText } from './design-scope';
import { accountId, decisionActions, settingsOf, stepActions, type DecisionAction, type FlowSettings, type Step } from './approval-definition';
import { applyApprovalEdits } from './approval-form';
import { approvalLeaves, approvalRoles, resolveWaves, type RouteFacts } from './approval-graph';
export type { Step } from './approval-definition';

const kinds = ['DESIGN','PUBLISH','ORDER','RECEIPT','ISSUE','CONSUME','RETURN','OTHER_RECEIPT','COUNT','TRANSFER','PROGRESS','DAILY','RECTIFY','CLASH','SIMULATION'] as const;
export type ApprovalKind = typeof kinds[number];
export const approvalNames: Record<ApprovalKind, string> = {
  DESIGN: '设计成果', PUBLISH: '成果发布审批', DAILY: '施工日报',
  OTHER_RECEIPT: '其他入库', COUNT: '库存盘点', TRANSFER: '调度', ORDER: '采购申请', RECEIPT: '采购验收', ISSUE: '领用', CONSUME: '消耗登记',
  RETURN: '退回', PROGRESS: '施工进度', RECTIFY: '整改复核', CLASH: '检测结果', SIMULATION: '施工模拟',
};
export function approvalKind(value: string): ApprovalKind {
  if (!(kinds as readonly string[]).includes(value)) throw new BadRequestException('审批业务类型无效。');
  return value as ApprovalKind;
}
export function approvalPermission(kind: string) {
  if (kind === 'DESIGN') return 'design.approve';
  if (kind === 'PUBLISH') return 'design.publish';
  return ['ORDER','RECEIPT','ISSUE','CONSUME','RETURN','OTHER_RECEIPT','COUNT','TRANSFER'].includes(kind) ? 'materials.approve' : 'site.approve';
}
export function approvalReadPermission(kind: string) {
  return kind === 'PUBLISH' ? 'design.read' : approvalPermission(kind).replace('.approve','.read');
}
export function defaultSteps(kind: string): Step[] {
  const permission = approvalPermission(kind);
  if (kind === 'PUBLISH') return [{ name: '成果发布审批', role: 'PUBLISHER' }];
  if (permission === 'design.approve') return [{ name: '专业审核', role: 'REVIEWER' }, { name: '成果复审', role: 'LEAD' }];
  if (permission === 'materials.approve') return [{ name: '物料复核', role: 'WAREHOUSE_REVIEW' }];
  return [{ name: '施工复核', role: 'SITE_REVIEW' }];
}
export const caseSelect = {
  id: true, serialNo: true, kind: true, title: true, subjectId: true, ownerId: true, revision: true, round: true, stage: true, status: true, steps: true,
  createdAt: true, updatedAt: true, payload: true, cursor: true, assigneeId: true, settings: true, owner: {select:{id:true,name:true}},
  events: { orderBy: [{ turn: { sort: 'asc', nulls: 'first' } }, { stage: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, actorId: true, actorName: true, stage: true, action: true, note: true, createdAt: true, targetId:true, targetName: true, targetStage: true } },
} satisfies Prisma.ApprovalCaseSelect;
export type ReviewCase = Prisma.ApprovalCaseGetPayload<{ select: typeof caseSelect }>;
export type Scope = { id: string; projectId: string; project: string; area: string };

export function completedApprovals(events: ReviewCase['events']) {
  const completed = new Map<number,string>();
  for (const event of events) {
    if (event.action === 'APPROVED') completed.set(event.stage,event.actorId);
    if (event.action === 'REJECTED' && event.targetStage !== null) {
      for (const stage of completed.keys()) if (stage >= event.targetStage) completed.delete(stage);
    }
  }
  return completed;
}
function excludedPeople(value: ReviewCase) {
  return [...(value.ownerId ? [value.ownerId] : []), ...completedApprovals(value.events).values()];
}
export function canInitiate(rule: FlowSettings['initiator'], user: User | null, project: string, area: string) {
  if (!rule?.roles?.length && !rule?.accountIds?.length) return true;
  return Boolean(user
    && (!rule.accountIds?.length || rule.accountIds.includes(user.id))
    && (!rule.roles?.length || grants(user,project,area).some(({role})=>rule.roles?.includes(role.code))));
}
function activeIndexes(value:ReviewCase) {
  if(value.status!=='PENDING')return [];
  const steps=value.steps as unknown as Step[];
  const wave=steps[value.stage]?.wave;
  const completed=completedApprovals(value.events);
  return steps.flatMap((step,index)=>(index===value.stage || (wave!==undefined && step.wave===wave)) && !completed.has(index)?[index]:[]);
}
function delegatedTo(value:ReviewCase,index:number) {
  for(const event of [...value.events].reverse()){
    if(event.action==='REJECTED' && event.targetStage!==null && index>=event.targetStage)break;
    if(event.stage===index && event.action==='TRANSFERRED')return event.targetId;
  }
  return (value.steps as unknown as Step[])[index]?.wave===undefined && index===value.stage ? value.assigneeId : null;
}
function approvedAccount(value:ReviewCase,index:number,id:string) {
  const step=(value.steps as unknown as Step[])[index];
  const assignee=delegatedTo(value,index);
  return assignee ? assignee===id : !step.accountIds?.length || step.accountIds.includes(id);
}
export function approvalView(value: ReviewCase, user: User, project: string, area: string) {
  const { settings: _settings, assigneeId: _assignee, steps: raw, ...rest } = value;
  const steps = raw as unknown as Step[];
  const active=activeIndexes(value);
  const scopeGrants=grants(user,project,area);
  const available=excludedPeople(value).includes(user.id)?undefined:active.find(index=>
    approvedAccount(value,index,user.id) && (steps[index].direct
      ? user.enabled && Boolean(steps[index].accountIds?.includes(user.id))
      : scopeGrants.some(({role})=>approvalRoles(steps[index]).includes(role.code) && eligibleApprovalRole(role,value.kind))));
  const stage=available ?? active[0] ?? value.stage;
  const node=steps[stage];
  const canDecide=available!==undefined;
  return { ...rest,stage,activeStages:active,steps:steps.map(({name,role,roles,gate,frozenSign,signerName,direct})=>({name,role,roles,gate,frozenSign,signerName,direct})),canDecide,
    ...(canDecide ? { actions:stepActions(node), returnTo:node.returnTo ?? 'submitter' } : {}),
    title: canDecide && node.fields?.title === 'hidden' ? value.serialNo ?? approvalNames[value.kind as ApprovalKind] : value.title,
  };
}

export async function canDirectDecision(db: Pick<Prisma.TransactionClient,'approvalCase'>, user:User, project:string, area:string,
  subjectId:string | undefined, caseId:unknown, kind?:ApprovalKind) {
  if (typeof caseId!=='string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(caseId) || !subjectId) return false;
  const record=await db.approvalCase.findFirst({
    where:{id:caseId,subjectId,kind,status:'PENDING',area:{code:area,project:{code:project,deletedAt:null}}},
    select:caseSelect,
  });
  if (!record) return false;
  const view=approvalView(record,user,project,area);
  return view.canDecide && view.steps[view.stage]?.direct===true;
}

async function dispatchCopies(tx: Prisma.TransactionClient, scope: Scope, value: ReviewCase, position: number) {
  const copies = settingsOf(value.settings).copies ?? [];
  const nodes = copies.map((step,stepKey)=>({step,stepKey})).filter(({step})=>step.after===position);
  if (!nodes.length) return;
  const readPermission = approvalReadPermission(value.kind);
  const grants = await tx.accessGrant.findMany({
    where:{projectId:scope.projectId, OR:[{areaId:null},{areaId:scope.id}], account:{enabled:true},
      role:{code:{in:nodes.filter(({step})=>!step.direct).map(({step})=>step.role)},permissions:{has:readPermission}}},
    select:{accountId:true,roleCode:true},
  });
  const ids=[...new Set(nodes.filter(({step})=>step.direct).flatMap(({step})=>step.accountIds ?? []))];
  const enabled = new Set((await tx.account.findMany({where:{enabled:true,id:{in:ids}},select:{id:true}})).map(person=>person.id));
  const records = nodes.flatMap(({step,stepKey}) => {
    const recipients = step.direct ? (step.accountIds ?? []).filter(id=>enabled.has(id))
      : grants.filter(row=>row.roleCode===step.role && (!step.accountIds?.length || step.accountIds.includes(row.accountId))).map(row=>row.accountId);
    return recipients.map(accountId=>({caseId:value.id,accountId,stepKey,name:step.name,fields:step.fields ?? {}}));
  });
  if (records.length) await tx.approvalCopy.createMany({data:records,skipDuplicates:true});
}

export async function startCase(tx: Prisma.TransactionClient, scope: Scope, kind: ApprovalKind, subjectId: string, title: string, user: User | null, payload?: Prisma.InputJsonObject, routeFacts:RouteFacts={}) {
  const [template, latest] = await Promise.all([
    tx.approvalTemplate.findUnique({ where: { projectId_kind: { projectId: scope.projectId, kind } } }),
    tx.approvalCase.findFirst({ where: { kind, subjectId }, orderBy: { round: 'desc' }, select: { round: true, status: true } }),
  ]);
  if (latest?.status === 'PENDING') throw new ConflictException('此记录已送审。');
  const graph = template ? template.steps as unknown as Step[] : defaultSteps(kind);
  const setup = settingsOf(template?.settings);
  const excluded=user?[user.id]:[];
  const roster=await scopedApprovers(tx,scope.projectId,scope.id,kind,graph);
  const waves=compiledPlan(graph,roster,excluded,{qty:typeof payload?.qty==='string'?payload.qty:undefined,...routeFacts,area:scope.area});
  const steps=waves.flat();
  const settings={...setup,copies:setup.copies?.map(copy=>({...copy,after:waves.slice(0,copy.after).flat().length})) ?? []};
  if (!canInitiate(settings.initiator,user,scope.project,scope.area)) throw new ForbiddenException('当前账号不在本表单设定的发起范围内。');
  assertReadiness(approvalReadiness(steps,roster,excluded));
  const created = await tx.approvalCase.create({
    data: { kind, subjectId, title, areaId: scope.id, ownerId: user?.id, round: (latest?.round ?? 0) + 1,
      payload, revision: template?.revision ?? 0, steps, settings },
    select: caseSelect,
  });
  await dispatchCopies(tx,scope,created,0);
  return {...created,currentApprovers:currentApprovalCandidates(created,roster)};
}
export type ApprovalPerson = { id: string; name: string; username: string; position?: string };
export type ScopedApprover = { person: ApprovalPerson; role: string; areaId: string | null };
type ApprovalReader = Pick<Prisma.TransactionClient, 'accessGrant' | 'approvalTemplate' | 'accessRole' | 'account'>;

export function eligibleApprovalRole(role: { permissions: string[]; policy: unknown }, kind: string) {
  return role.permissions.includes(approvalPermission(kind)) && approvalAllowed(role, kind);
}

export async function scopedApprovers(db: ApprovalReader, projectId: string, areaId: string | null, kind: string, steps: Step[]) {
  if (!steps.length) return [];
  const leaves=approvalLeaves(steps);
  const ids=[...new Set(leaves.filter(step=>step.direct).flatMap(step=>step.accountIds ?? []))];
  const [rows,selected] = await Promise.all([
    db.accessGrant.findMany({
    where: {
      projectId, OR: [{ areaId: null }, ...(areaId ? [{ areaId }] : [])],
      account: { enabled: true },
      role: { code: { in: leaves.flatMap(approvalRoles) }, permissions: { has: approvalPermission(kind) } },
    },
    select: { areaId: true, roleCode: true, account: { select: { id: true, name: true, username: true } },
      role: { select: { name:true, permissions: true, policy: true } } },
    }),
    db.account.findMany({where:{id:{in:ids},enabled:true},select:{id:true,name:true,username:true,admin:true,grants:{
      where:{project:{deletedAt:null}},select:{projectId:true,areaId:true,role:{select:{name:true,permissions:true,policy:true}}},
    }}}),
  ]);
  return [...rows.filter(row => eligibleApprovalRole(row.role, kind))
    .map(row => ({ person: {...row.account,position:row.role.name}, role: row.roleCode, areaId: row.areaId })),
    ...selected.map(({grants,admin,...person})=>{
      const local=grants.filter(grant=>grant.projectId===projectId && (!grant.areaId || grant.areaId===areaId));
      const choices=[...local,...grants];
      const relevant=choices.find(({role})=>eligibleApprovalRole(role,kind))
        ?? choices.find(({role})=>role.permissions.includes(approvalPermission(kind))) ?? choices[0];
      return {person:{...person,position:admin?'平台管理员':relevant?.role.name},role:'',areaId};
    })];
}

function matchesRole(step:Step,person:ScopedApprover) {
  return step.direct ? person.role==='' && Boolean(step.accountIds?.includes(person.person.id)) : approvalRoles(step).includes(person.role);
}

function matchesNode(step:Step,person:ScopedApprover) {
  return matchesRole(step,person) && (!step.accountIds?.length || step.accountIds.includes(person.person.id));
}

export function approvalReadiness(steps: Step[], roster: ScopedApprover[], excluded: readonly string[] = []) {
  const nodes = steps.map(step => {
    const unique = new Map(roster.filter(person => matchesNode(step,person)).map(({ person }) => [person.id, person]));
    const candidates = [...unique.values()].filter(person => !excluded.includes(person.id));
    return { ...step, candidates, excludedCount: unique.size - candidates.length,
      reason: null as 'missing' | 'excluded' | 'overlap' | null };
  });
  const assignment = new Map<string, number>();
  function assign(stage: number, visited: Set<string>): boolean {
    for (const { id } of nodes[stage].candidates) {
      if (visited.has(id)) continue;
      visited.add(id);
      const occupied = assignment.get(id);
      if (occupied === undefined || assign(occupied, visited)) { assignment.set(id, stage); return true; }
    }
    return false;
  }
  for (let i=0;i<nodes.length;i++) {
    const node = nodes[i];
    if (!node.candidates.length) node.reason = node.excludedCount ? 'excluded' : 'missing';
    else if (!assign(i, new Set())) node.reason = 'overlap';
  }
  return { ready: nodes.every(node => node.reason === null), nodes };
}

function compiledPlan(graph:Step[],roster:ScopedApprover[],excluded:readonly string[],facts:RouteFacts) {
  const waves=resolveWaves(graph,facts).map(wave=>wave.flatMap(step=>{
    if(step.sign!=='all')return [step];
    const eligibleIds=[...new Set(roster.filter(person=>matchesNode(step,person) && !excluded.includes(person.person.id)).map(row=>row.person.id))].sort();
    const ids=step.accountIds?.length?step.accountIds.filter(id=>!excluded.includes(id)):eligibleIds;
    return ids.length ? ids.map(id=>({...step,accountIds:[id],frozenSign:true,signerName:roster.find(({person})=>person.id===id)?.person.name,actions:{...step.actions,TRANSFERRED:{...stepActions(step).TRANSFERRED,enabled:false}}})) : [step];
  }));
  if(waves.flat().length>64)throw new BadRequestException('审批路径最多包含 64 个办理人席位，请缩小会签的账号范围。');
  return waves;
}
export function graphReadiness(graph:Step[],roster:ScopedApprover[],excluded:readonly string[],facts:RouteFacts) {
  const waves=compiledPlan(graph,roster,excluded,facts);
  const check=approvalReadiness(waves.flat(),roster,excluded);
  let start=0;
  const nodes=graph.map((node,index)=>{
    const slice=check.nodes.slice(start,start+waves[index].length);
    start+=waves[index].length;
    const candidates=[...new Map(slice.flatMap(item=>item.candidates).map(person=>[person.id,person])).values()];
    return {...node,candidates,reason:slice.find(item=>item.reason)?.reason??null,excludedCount:slice.reduce((n,item)=>n+item.excludedCount,0),
      branchesChecked:slice.map(({name,role,roles,gate,candidates,reason,direct})=>({name,role,roles,gate,candidates,reason,direct}))};
  });
  return {ready:check.ready,nodes};
}
export async function savedApprovalPlan(db: ApprovalReader, scope: Scope, kind: ApprovalKind, submitter: User, facts:RouteFacts={}) {
  const template=await db.approvalTemplate.findUnique({where:{projectId_kind:{projectId:scope.projectId,kind}}});
  const graph=template?template.steps as unknown as Step[]:defaultSteps(kind);
  const [roster,roles]=await Promise.all([scopedApprovers(db,scope.projectId,scope.id,kind,graph),db.accessRole.findMany({
    where:{code:{in:approvalLeaves(graph).flatMap(approvalRoles)}},select:{code:true,name:true}})]);
  const names=new Map(roles.map(role=>[role.code,role.name]));
  const plan=graphReadiness(graph,roster,[submitter.id],{...facts,area:scope.area});
  const startAllowed=canInitiate(settingsOf(template?.settings).initiator,submitter,scope.project,scope.area);
  return {ready:plan.ready&&startAllowed,startAllowed,revision:template?.revision??0,
    nodes:plan.nodes.map(({candidates,name,role,roles,reason,excludedCount,branchesChecked,direct})=>({name,role,roles,direct,
      roleName:direct?'指定审批人':(roles??[role]).map(code=>names.get(code)??code).join('、'),reason,excludedCount,candidateCount:candidates.length,
      branchesChecked:branchesChecked.map(({candidates,...node})=>({...node,candidateCount:candidates.length}))}))};
}
function assertReadiness(plan:ReturnType<typeof approvalReadiness>) {
  const blocked=plan.nodes.find(node=>node.reason);
  if(!blocked)return;
  const role=blocked.direct?'指定审批人':approvalRoles(blocked).join('、');
  const reason=blocked.reason==='overlap'?'各节点缺少可独立办理的账号'
    :blocked.reason==='excluded'?'候选中只有发起人或本轮已办理人员'
    :blocked.direct?'没有可用的已选账号':'旧版岗位匹配没有找到启用账号';
  throw new ConflictException('节点「'+blocked.name+'」（'+role+'）：'+reason+'。请在审批配置中核对并选择办理人。');
}
async function requireAssignments(tx:Prisma.TransactionClient,scope:Scope,kind:ApprovalKind,steps:Step[],excluded:string[]) {
  if(steps.length)assertReadiness(approvalReadiness(steps,await scopedApprovers(tx,scope.projectId,scope.id,kind,steps),excluded));
}

export function activeApprovalSteps(value:ReviewCase) {
  const steps=value.steps as unknown as Step[];
  return activeIndexes(value).map(index=>steps[index]);
}
export function currentApprovalCandidates(value:ReviewCase,roster:ScopedApprover[]) {
  const steps=value.steps as unknown as Step[];
  const excluded=new Set(excludedPeople(value));
  return [...new Map(activeIndexes(value).flatMap(index=>roster.filter(row=>matchesRole(steps[index],row)
    && !excluded.has(row.person.id) && approvedAccount(value,index,row.person.id)).map(({person})=>[person.id,{id:person.id,name:person.name,position:person.position}] as const))).values()];
}
export async function currentApprovalPeople(tx:ApprovalReader,value:ReviewCase,scope:Scope) {
  return currentApprovalCandidates(value,await scopedApprovers(tx,scope.projectId,scope.id,value.kind,activeApprovalSteps(value)));
}
export async function transferCandidates(tx:ApprovalReader,value:ReviewCase,scope:Scope,actor:User) {
  const view=approvalView(value,actor,scope.project,scope.area);
  const node=(value.steps as unknown as Step[])[view.stage];
  if(!view.canDecide || !node || node.frozenSign)return [];
  const excluded=new Set([...excludedPeople(value),actor.id]);
  const roster=await scopedApprovers(tx,scope.projectId,scope.id,value.kind,[node]);
  return [...new Map(roster.filter(row=>matchesRole(node,row) && !excluded.has(row.person.id)).map(({person})=>[person.id,person])).values()];
}
function groupStart(steps:Step[],index:number) {
  const wave=steps[index]?.wave;
  return wave===undefined?index:steps.findIndex(step=>step.wave===wave);
}
function groupEnd(steps:Step[],index:number) {
  const wave=steps[index]?.wave;
  if(wave===undefined)return index+1;
  const next=steps.findIndex((step,position)=>position>index && step.wave!==wave);
  return next<0?steps.length:next;
}
export async function decideCase(tx: Prisma.TransactionClient, scope: Scope, kind: ApprovalKind, subjectId: string, user: User, input: unknown) {
  const body = fields(input);
  if (typeof body.action !== 'string' || !(decisionActions as readonly string[]).includes(body.action)) throw new BadRequestException('请选择有效的审批操作。');
  const action = body.action as DecisionAction;
  const note = optionalDesignText(body.note, '审批意见', 800);
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ApprovalCase" WHERE "areaId"=${scope.id}::uuid AND kind=${kind} AND "subjectId"=${subjectId}::uuid
    ORDER BY round DESC LIMIT 1 FOR UPDATE
  `;
  if (!locked) throw new NotFoundException('找不到审批单。');
  const value = await tx.approvalCase.findUniqueOrThrow({ where: { id: locked.id }, select: caseSelect });
  const active=activeIndexes(value);
  const advanced=active.some(index=>{const node=(value.steps as unknown as Step[])[index];return node.gate||node.frozenSign;});
  const hasReroute = advanced || value.events.some(event => event.action === 'TRANSFERRED' || event.targetStage !== null);
  const view=approvalView(value,user,scope.project,scope.area);
  if (value.status !== 'PENDING' || body.caseId !== value.id || !active.includes(Number(body.stage))
    || ((body.cursor !== undefined || hasReroute) && body.cursor !== value.cursor)) {
    throw new ConflictException('审批已变化，请刷新后操作。');
  }
  if (!view.canDecide || body.stage !== view.stage) throw new ForbiddenException('当前节点需要由此单据的独立审批人处理。');
  const steps = value.steps as unknown as Step[];
  const step = steps[view.stage];
  const waveEnd=groupEnd(steps,view.stage);
  const completed=completedApprovals(value.events);
  const rule = stepActions(step)[action];
  if (!rule.enabled) throw new ForbiddenException('此节点未启用该操作。');
  if (rule.required && !note) throw new BadRequestException('请填写'+rule.label+'意见。');
  if (action !== 'APPROVED' && Object.keys(fields(body.edits)).length) throw new BadRequestException('审批字段随通过操作保存。');

  let status = 'PENDING';
  let stage = value.stage;
  let target: ApprovalPerson | undefined;
  let targetStage: number | undefined;
  if (action === 'APPROVED') {
    const other=activeIndexes(value).filter(index=>index!==view.stage);
    const pending=[...other.map(index=>{const account=delegatedTo(value,index);return account?{...steps[index],accountIds:[account]}:steps[index];}),...steps.slice(waveEnd)];
    await requireAssignments(tx,scope,kind,pending,[...excludedPeople(value),user.id]);
    await applyApprovalEdits(tx,value,user,scope,step.fields,body.edits,step.direct===true);
    if(!other.length){if(waveEnd===steps.length)status='APPROVED';else stage=waveEnd;}
  } else if (action === 'DENIED') {
    status = 'DENIED';
  } else if (action === 'REJECTED') {
    if (step.returnTo === 'previous' && stage > 0) {
      stage=groupStart(steps,stage-1);
      targetStage = stage;
      const earlier = [...completed].filter(([index])=>index<stage).map(([,id])=>id);
      await requireAssignments(tx,scope,kind,steps.slice(stage),[...earlier,...(value.ownerId?[value.ownerId]:[])]);
    } else status = 'REJECTED';
  } else {
    const id = accountId(body.targetId);
    target = (await transferCandidates(tx,value,scope,user)).find(({id:key})=>key===id);
    if (!target) throw new ForbiddenException('只能转交给该节点的其他可办理账号。');
    const other=activeIndexes(value).filter(index=>index!==view.stage);
    await requireAssignments(tx,scope,kind,[...other.map(index=>{const account=delegatedTo(value,index);return account?{...steps[index],accountIds:[account]}:steps[index];}),...steps.slice(waveEnd)],[...excludedPeople(value),target.id]);
  }

  const updated = await tx.approvalCase.update({ where: { id: value.id }, data: {
    status, stage, cursor:{increment:1}, assigneeId:target?.id ?? null,
    events: { create: { actorId:user.id,actorName:user.name,stage:view.stage,action,note,turn:value.cursor+1,
      targetId:target?.id,targetName:target?.name,targetStage } },
  }, select: caseSelect });
  if (action === 'APPROVED' && (stage!==value.stage || status==='APPROVED')) await dispatchCopies(tx,scope,updated,waveEnd);
  await log(tx,user,action,kind+':'+subjectId,step.name);
  return approvalView(updated,user,scope.project,scope.area);
}
export function directDecision(result:ReturnType<typeof approvalView>) {
  const event=result.events.at(-1);
  return event && result.steps[event.stage]?.direct===true ? {id:result.id,status:result.status} : undefined;
}
export async function lockArea(tx: Prisma.TransactionClient, areaId: string) {
  await tx.$queryRaw`SELECT id FROM "Area" WHERE id = ${areaId}::uuid FOR UPDATE`;
}
