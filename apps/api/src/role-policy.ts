import { BadRequestException } from '@nestjs/common';

export const pageGroups = {
  foundation: ['records','materials','standards','components'],
  bim: ['records','models','convert','viewer','versions','components','export'],
  workflow: ['records','tasks','progress','submission','reviews','history','release'],
  construction: ['records','model','tasks','daily','progress','clash','simulation','activity','issues','sync'],
  procurement: ['records','plan','orders','receipts','other-receipt'],
  materials: ['records','overview','quantities','purchases','orders','receipts','issue','consume','return','count','transfer','stock','trace'],
  mobile: ['records','home','files','progress','submit','feedback'],
} satisfies Record<string,string[]>;
export const pageKeys = Object.entries(pageGroups).flatMap(([module, pages]) => pages.map(page => module + '/' + page));
export const writePageKeys = [
  'foundation/materials','foundation/standards','foundation/components',
  'bim/convert','bim/viewer','bim/components','workflow/tasks','workflow/submission','workflow/release',
  'construction/tasks','construction/daily','construction/progress','construction/clash','construction/simulation','construction/issues','construction/sync',
  'procurement/plan','procurement/orders','procurement/receipts','procurement/other-receipt','materials/count','materials/transfer',
  'materials/purchases','materials/orders','materials/receipts','materials/issue','materials/consume','materials/return','mobile/submit',
];
const approvalPages: Record<string,string[]> = {
  DESIGN:['workflow/submission','workflow/reviews'], PUBLISH:['workflow/release'], ORDER:['procurement/orders','materials/orders'], RECEIPT:['procurement/receipts','materials/receipts'], ISSUE:['materials/issue'],
  OTHER_RECEIPT:['procurement/other-receipt'], COUNT:['materials/count'], TRANSFER:['materials/transfer'], DAILY:['construction/daily','construction/activity'],
  CONSUME:['materials/consume'], RETURN:['materials/return'], PROGRESS:['construction/progress','construction/sync','construction/activity'],
  RECTIFY:['construction/activity'], CLASH:['construction/clash','construction/activity'], SIMULATION:['construction/simulation','construction/activity'],
};
export const approvalPage = (kind: string) => approvalPages[kind] ?? [];
export const fieldSettings = [
  { key:'design.assignee', label:'设计任务 · 负责人', permissions:['design.read'] },
  { key:'design.drawing', label:'发布成果 · 图纸附件', permissions:['design.read','site.read','field.read'] },
  { key:'site.description', label:'现场问题与反馈 · 问题描述', permissions:['site.read','field.read'] },
  { key:'site.evidence', label:'现场照片与附件', permissions:['site.read','field.read'] },
  { key:'site.progressNote', label:'施工进度 · 进度说明', permissions:['site.read'] },
  { key:'site.resolution', label:'施工整改 · 整改结果', permissions:['site.read','field.read'] },
  { key:'site.reportDetail', label:'施工记录 · 检测及工序说明', permissions:['site.read'] },
  { key:'materials.stockNote', label:'物料单据 · 备注', permissions:['materials.read'] },
] as const;
type FieldAccess = 'hidden'|'read'|'edit';
export type RolePolicy = { readPages: string[]; writePages: string[]; approveKinds: string[]; fields: Record<string,FieldAccess> };
export type PolicyRole = { permissions: string[]; policy: unknown };
export function policyOf(role: PolicyRole) {
  return role.policy as RolePolicy | null;
}
const legacyPages: Record<string,string> = {'procurement/plan':'materials/purchases','procurement/orders':'materials/orders','procurement/receipts':'materials/receipts'};
export function pageAllowed(role: PolicyRole, pages: readonly string[], write = false) {
  const policy = policyOf(role);
  return !policy || pages.some(page => (write ? policy.writePages : policy.readPages).some(key=>key===page || key===legacyPages[page]));
}
export function approvalAllowed(role: PolicyRole, kind: string) {
  const policy = policyOf(role);
  return !policy || (policy.approveKinds.includes(kind) && pageAllowed(role, approvalPage(kind)));
}
function list(input: unknown, allowed: readonly string[]) {
  if (!Array.isArray(input) || input.some(key => typeof key !== 'string' || !allowed.includes(key))) {
    throw new BadRequestException('权限配置包含无效的页面或单据类型。');
  }
  return [...new Set(input as string[])];
}
export function parsePolicy(raw: unknown): RolePolicy {
  if (typeof raw !== 'object' || !raw || Array.isArray(raw)) throw new BadRequestException('权限配置格式不正确。');
  const input = raw as Record<string,unknown>;
  const readPages = list(input.readPages, pageKeys);
  const writePages = list(input.writePages, writePageKeys);
  const approveKinds = list(input.approveKinds, Object.keys(approvalPages));
  if (writePages.some(page => !readPages.includes(page))) throw new BadRequestException('开启操作前，请先勾选对应页面的查看权限。');
  if (approveKinds.some(kind => !approvalPage(kind).some(page => readPages.includes(page)))) {
    throw new BadRequestException('开启审批前，请先勾选对应的审核或单据页面。');
  }
  const fields: RolePolicy['fields'] = {};
  const rawFields = input.fields ?? {};
  if (typeof rawFields !== 'object' || Array.isArray(rawFields)) throw new BadRequestException('字段权限格式不正确。');
  for (const [key,value] of Object.entries(rawFields)) {
    if (!fieldSettings.some(field => field.key === key) || (value !== 'hidden' && value !== 'read' && value !== 'edit')) {
      throw new BadRequestException('字段权限无效。');
    }
    fields[key] = value;
  }
  return { readPages, writePages, approveKinds, fields };
}
