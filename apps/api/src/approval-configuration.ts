import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { approvalKind, approvalReadPermission, eligibleApprovalRole, type ScopedApprover, type Step } from './approvals';
import { log, type User } from './access';
import { fields, validCode } from './record-input';
import { pageAllowed } from './role-policy';
import { accountId, parseFlowSettings } from './approval-definition';
import { approvalPermission } from './approvals';
import { approvalLeaves, approvalRoles, parseGraphNode } from './approval-graph';

export function readApprovalConfiguration(value: unknown) {
  const body = fields(value);
  const kind = approvalKind(String(body.kind));
  const project = validCode(body.project,'项目');
  const area = body.area ? validCode(body.area,'区域') : null;
  if (!Array.isArray(body.steps) || !body.steps.length || body.steps.length > 8) throw new BadRequestException('请设置 1–8 个审批节点。');
  const steps: Step[] = body.steps.map((entry,index)=>parseGraphNode(entry,kind,index));
  const settings = parseFlowSettings(body.settings,kind,steps.length);
  const submitterId = body.submitterId ? accountId(body.submitterId) : undefined;
  const raw = body.assignments ?? [];
  if (!Array.isArray(raw) || raw.length > 64) throw new BadRequestException('本次最多可新增 64 条人员授权。');
  const assignments = raw.map(entry => {
    const item = fields(entry);
    const role = validCode(item.role,'授权角色');
    if (item.scope !== 'project' && item.scope !== 'area') throw new BadRequestException('请选择授权范围。');
    if (item.scope === 'area' && !area) throw new BadRequestException('请先选择要授权的区域。');
    if (!approvalLeaves(steps).some(step => approvalRoles(step).includes(role)) && !(kind === 'DESIGN' && role === 'PUBLISHER') && !settings.copies?.some(node=>node.role===role)
      && !settings.initiator?.roles?.includes(role)) {
      throw new BadRequestException('请选择已配置在当前流程中的角色。');
    }
    return { id: accountId(item.accountId), role, scope: item.scope };
  });
  const revision = body.revision;
  if (revision !== undefined && (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0)) {
    throw new BadRequestException('审批配置版本无效。');
  }
  const facts=fields(body.facts);
  const preview={hasDrawing:typeof facts.hasDrawing==='boolean'?facts.hasDrawing:undefined,
    qty:typeof facts.qty==='string' && /^\d{1,12}(?:\.\d{1,6})?$/.test(facts.qty)?facts.qty:undefined};
  return { kind, project, area, steps, settings, preview, submitterId, assignments, revision };
}
type Configuration = ReturnType<typeof readApprovalConfiguration>;

export async function approvalConfigurationScope(db: Pick<Prisma.TransactionClient,'project'|'area'>, input: Configuration) {
  const project = await db.project.findUnique({ where: { code: input.project, deletedAt: null }, select: { id: true, code: true } });
  if (!project) throw new NotFoundException('项目不存在。');
  const area = input.area ? await db.area.findUnique({
    where: { projectId_code: { projectId: project.id, code: input.area } }, select: { id: true },
  }) : null;
  if (input.area && !area) throw new NotFoundException('所选区域不属于该项目。');
  return { project, area };
}

export async function prepareApprovers(db: Pick<Prisma.TransactionClient,'account'|'accessRole'>, input: Configuration, areaId: string | null) {
  const codes = [...approvalLeaves(input.steps).flatMap(approvalRoles), ...input.assignments.map(row=>row.role),
    ...(input.settings.initiator?.roles ?? []), ...(input.settings.copies ?? []).map(node=>node.role)];
  const roles = await db.accessRole.findMany({where:{code:{in:codes}}});
  const known = new Map(roles.map(role=>[role.code,role]));
  if (input.settings.initiator?.roles?.some(code=>!known.has(code))) throw new BadRequestException('发起角色不存在。');
  const permission = approvalReadPermission(input.kind);
  if (input.settings.copies?.some(node=>!node.direct && !known.get(node.role)?.permissions.includes(permission))) {
    throw new BadRequestException('抄送角色需要对应业务的查看权限。');
  }
  const eligible = new Set(roles.filter(role=>eligibleApprovalRole(role,input.kind)).map(role=>role.code));
  const invalid = approvalLeaves(input.steps).find(step=>approvalRoles(step).some(role=>!eligible.has(role)));
  if (invalid) throw new BadRequestException('节点「' + invalid.name + '」的角色需要开启对应业务的审批和页面查看权限。');
  if (input.assignments.some(row=>row.role==='PUBLISHER' && !input.steps.some(step=>step.role===row.role))
    && !roles.some(role=>role.code==='PUBLISHER' && role.permissions.includes('design.publish') && pageAllowed(role,['workflow/release'],true))) {
    throw new BadRequestException('成果发布角色需要开启「成果发布与归档」的操作权限。');
  }
  const chosen = [...new Set([...approvalLeaves(input.steps), ...(input.settings.copies ?? [])]
    .filter(node=>node.direct).flatMap(node=>node.accountIds ?? []))];
  if (chosen.length && await db.account.count({where:{id:{in:chosen},enabled:true}}) !== chosen.length) {
    throw new BadRequestException('所选审批人或抄送人含停用账号，请重新选择。');
  }
  if (!input.assignments.length) return [];
  const people = await db.account.findMany({
    where: { id: { in: [...new Set(input.assignments.map(row=>row.id))] }, enabled: true },
    select: { id: true, name: true, username: true },
  });
  const lookup = new Map(people.map(person=>[person.id,person]));
  return input.assignments.map(row=>{
    const person=lookup.get(row.id);
    if (!person) throw new BadRequestException('待授权列表包含不存在或已停用的账号。');
    return { person, role: row.role, areaId: row.scope === 'area' ? areaId : null };
  });
}

export async function grantApprovalPeople(tx: Prisma.TransactionClient, user: User, projectId: string, roster: ScopedApprover[]) {
  const ids = [...new Set(roster.map(row=>row.person.id))];
  if (!ids.length) return 0;
  const placeholders=Prisma.join(ids.map(id=>Prisma.sql`${id}::uuid`));
  const locked = await tx.$queryRaw<{id:string}[]>`
    SELECT id FROM "Account" WHERE enabled AND id IN (${placeholders})
    ORDER BY id FOR UPDATE
  `;
  if (locked.length !== ids.length) throw new ConflictException('有账号在保存前被停用，请刷新后重新选择。');
  let added = 0;
  for (const { person, role, areaId } of roster) {
    const data = { accountId: person.id, projectId, roleCode: role };
    const existing = await tx.accessGrant.findFirst({
      where: { ...data, OR: [{areaId:null}, ...(areaId ? [{areaId}] : [])] },
    });
    if (existing) continue;
    await tx.accessGrant.create({ data: { ...data, areaId } });
    await log(tx,user,'授予审批配置角色',person.username,role);
    added++;
  }
  return added;
}
