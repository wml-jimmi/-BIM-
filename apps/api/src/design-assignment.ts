import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { log, type User } from './access';
import { accountId } from './approval-definition';
import type { Scope } from './approvals';
import { optionalDesignText } from './design-scope';
import { validCode, validName } from './record-input';
import type { Evidence } from './site-evidence';

type AssignmentReader = Pick<Prisma.TransactionClient, 'account'>;
const person = {id:true,username:true,name:true} as const;

export async function designAssignees(tx: AssignmentReader) {
  return tx.account.findMany({where:{enabled:true},select:{...person,admin:true,grants:{
    where:{project:{deletedAt:null}},
    select:{role:{select:{name:true}}},
  }},orderBy:{username:'asc'}}).then(rows=>rows.map(({admin,grants,...entry})=>({
    ...entry,roleName:admin?'平台管理员':[...new Set(grants.map(({role})=>role.name))].join(' / '),
  })));
}

export async function requireDesignAssignee(tx: AssignmentReader, raw: unknown) {
  const id = accountId(raw);
  const assignee = await tx.account.findFirst({where:{id,enabled:true},select:person});
  if (!assignee) throw new BadRequestException('请选择在用账号作为此任务的负责人。');
  return assignee;
}

function requiredText(value: unknown, label: string, limit: number) {
  const text = optionalDesignText(value, label, limit);
  if (!text) throw new BadRequestException(label+'需填写。');
  return text;
}

function calendarDate(value: unknown) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('截止日期格式需为 YYYY-MM-DD。');
  const date = new Date(value+'T00:00:00.000Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0,10) !== value) throw new BadRequestException('截止日期无效。');
  return date;
}

export async function createDesignAssignment(tx: Prisma.TransactionClient, scope: Scope, user: User, input: {
  code?: unknown; title: unknown; scope: unknown; assigneeId: unknown; requirements: unknown; deliverableRequirements: unknown;
  dueDate?: unknown; attachments?: Evidence[]; baseReleaseId?: string;
}) {
  const code = input.code == null || input.code === '' ? '' : validCode(input.code,'已有任务编码');
  const legacy = code && await tx.deliverableVersion.findFirst({where: {areaId:scope.id,code,taskId:null},select:{id:true}});
  if (legacy) throw new ConflictException('该编码已用于区域内的历史成果，请使用其他任务编码。');
  const assignee = await requireDesignAssignee(tx, input.assigneeId);
  const row = await tx.designTask.create({
    data: {
      areaId: scope.id, code, title: validName(input.title, '任务名称'),
      scope: requiredText(input.scope,'设计范围',500), requirements: requiredText(input.requirements,'任务要求',1500),
      deliverableRequirements: requiredText(input.deliverableRequirements,'交付要求',1200),
      dueDate: calendarDate(input.dueDate), attachments: input.attachments ?? [],
      assignee: assignee.name, assigneeId: assignee.id, assignedById: user.id, assignedAt: new Date(),
      baseReleaseId: input.baseReleaseId,
    },
    select: {id:true,serialNo:true,code:true,title:true,assignee:true,assigneeId:true,assignedAt:true},
  });
  await log(tx, user, '下发设计任务', row.id, assignee.username);
  return row;
}

export const designTaskProgress = {status:true, submittedAt:true} satisfies Prisma.DeliverableVersionSelect;
type LatestSubmission = Prisma.DeliverableVersionGetPayload<{select:typeof designTaskProgress}>;

export function assignmentPending(task: {assigneeId: string|null; assignedAt: Date|null}, latest?: LatestSubmission) {
  return Boolean(task.assigneeId && (!latest || latest.status === 'REJECTED'
    || (['PUBLISHED','DENIED','SUPERSEDED'].includes(latest.status) && task.assignedAt && latest.submittedAt && task.assignedAt > latest.submittedAt)));
}
export function canSubmitTask(user: User, task: {assigneeId: string|null}, latest?: LatestSubmission) {
  return user.enabled && user.id === task.assigneeId
    && (!latest || ['DRAFT','REJECTED','DENIED','PUBLISHED','SUPERSEDED'].includes(latest.status));
}

