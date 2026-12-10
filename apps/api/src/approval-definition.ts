import { BadRequestException } from '@nestjs/common';
import { fields, validCode, validName } from './record-input';

export const decisionActions = ['APPROVED', 'DENIED', 'REJECTED', 'TRANSFERRED'] as const;
export type DecisionAction = typeof decisionActions[number];
export type FieldMode = 'read' | 'edit' | 'hidden';
export type NodeFields = Record<string, FieldMode>;
export type NodeAction = { enabled: boolean; label: string; required: boolean };
export type Step = {
  name: string; role: string; direct?: true; accountIds?: string[]; actions?: Partial<Record<DecisionAction, NodeAction>>;
  fields?: NodeFields; returnTo?: 'previous' | 'submitter';
  roles?: string[]; sign?: 'any' | 'all'; branches?: Step[]; routes?: ApprovalRoute[];
  wave?: number; gate?: string; frozenSign?: boolean; signerName?: string;
};
export type ApprovalRoute = { label:string; field:'area'|'hasDrawing'|'qty'|'default'; value?:string; step:Step };
export type Initiator = { roles?: string[]; accountIds?: string[] };
export type CopyStep = { after: number; name: string; role: string; direct?: true; accountIds?: string[]; fields?: NodeFields };
export type FlowSettings = { initiator?: Initiator; copies?: CopyStep[] };
export const defaultActions: Record<DecisionAction, NodeAction> = {
  APPROVED: { enabled: true, label: '通过', required: false },
  DENIED: { enabled: true, label: '拒绝', required: true },
  REJECTED: { enabled: true, label: '驳回', required: true },
  TRANSFERRED: { enabled: true, label: '转交', required: true },
};

type FormField = { key: string; label: string; edit?: 'text' | 'percent'; scope?: string };
const stockFields: FormField[] = [
  { key: 'release', label: '成果版本' }, { key: 'material', label: '物料 / 规格 / 单位' },
  { key: 'qty', label: '数量' }, { key: 'batch', label: '批次' },
  { key: 'location', label: '施工位置', edit: 'text' },
  { key: 'note', label: '业务备注', edit: 'text', scope: 'materials.stockNote' },
];
const siteFields: FormField[] = [{ key: 'release', label: '成果版本' }, { key: 'evidence', label: '照片与附件', scope: 'site.evidence' }];
export const formFields: Record<string, FormField[]> = {
  DESIGN: [
    { key: 'task', label: '设计任务' }, { key: 'title', label: '成果名称', edit: 'text' },
    { key: 'version', label: '成果版本' }, { key: 'models', label: '送审模型' },
    { key: 'drawing', label: '图纸附件', scope: 'design.drawing' }, { key: 'evidence', label: '成果附件', scope: 'design.drawing' },
    { key: 'takeoff', label: '确认算量' }, { key: 'note', label: '提交说明' },
  ],
  PUBLISH: [
    { key: 'title', label: '发布申请名称', edit: 'text' }, { key: 'release', label: '待发布版本' },
    { key: 'priorRelease', label: '上一发布版' }, { key: 'models', label: '本次 BIM 版本' },
    { key: 'priorModels', label: '上一发布版 BIM' }, { key: 'drawing', label: '设计图纸', scope: 'design.drawing' },
    { key: 'priorDrawing', label: '上一版图纸', scope: 'design.drawing' },
    { key: 'takeoff', label: '确认算量' }, { key: 'priorTakeoff', label: '上一版确认算量' }, { key: 'note', label: '发布说明' }, { key: 'evidence', label: '发布申请附件' },
  ],
  DAILY: [...siteFields, { key: 'date', label: '施工日期' }, { key: 'completed', label: '当日完成情况' }, { key: 'factors', label: '影响进展因素' }],
  OTHER_RECEIPT: [...stockFields, {key:'sourceName',label:'来源'}, {key:'reason',label:'入库原因'}],
  COUNT: [...stockFields, {key:'bookQty',label:'系统账面库存'}, {key:'difference',label:'盘盈或盘亏'}, {key:'reason',label:'盘点说明'}],
  TRANSFER: [...stockFields, {key:'destination',label:'去向'}, {key:'reason',label:'调度原因'}],
  ORDER: [...stockFields, { key: 'reason', label: '补充采购原因' }],
  RECEIPT: [...stockFields, {key:'outcome',label:'检验结果'}, {key:'reason',label:'不合格原因'}, {key:'evidence',label:'验收资料'}], ISSUE: stockFields, RETURN: stockFields,
  CONSUME: [...stockFields, { key: 'lossQty', label: '其中损耗量' }],
  PROGRESS: [...siteFields, { key: 'percent', label: '施工进度 (%)', edit: 'percent' }, {key:'workStep',label:'工序'},
    {key:'workDate',label:'施工日期'}, {key:'workQuantity',label:'本次工程量'}, {key:'workUnit',label:'工程量单位'},
    { key: 'note', label: '进度说明', edit: 'text', scope: 'site.progressNote' }],
  RECTIFY: [...siteFields, { key: 'description', label: '现场问题', scope: 'site.description' }, { key: 'resolution', label: '整改结果', edit: 'text', scope: 'site.resolution' }],
  CLASH: [...siteFields, { key: 'source', label: '检测来源' }, { key: 'detail', label: '检测说明', edit: 'text', scope: 'site.reportDetail' }],
  SIMULATION: [...siteFields, { key: 'steps', label: '工序与日序' }, { key: 'detail', label: '模拟说明', edit: 'text', scope: 'site.reportDetail' }],
};

export function accountId(input: unknown) {
  if (typeof input !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input)) {
    throw new BadRequestException('请选择有效账号。');
  }
  return input.toLowerCase();
}
function list<T>(raw: unknown, max: number, parse: (input: unknown) => T) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > max) throw new BadRequestException('审批人员规则格式无效。');
  return [...new Set(raw.map(parse))];
}
function readFields(kind: string, raw: unknown, canEdit: boolean): NodeFields {
  const result: NodeFields = {};
  for (const [key, mode] of Object.entries(fields(raw))) {
    const field = formFields[kind]?.find(field => field.key === key);
    if (!field || (mode !== 'read' && mode !== 'hidden' && !(mode === 'edit' && canEdit && field.edit))) {
      throw new BadRequestException('字段权限无效，计算字段和业务关联只能查看或隐藏。');
    }
    result[key] = mode;
  }
  return result;
}

export function stepActions(step: Step | undefined) {
  return { ...defaultActions, ...step?.actions };
}
export function parseStep(raw: unknown, kind: string, index: number): Step {
  const item = fields(raw);
  const direct = item.direct === true;
  const roles = direct ? [] : list(item.roles, 12, role=>validCode(role,'审批岗位'));
  const step: Step = { name: validName(item.name, '节点名称'), role: direct ? '' : roles[0] ?? validCode(item.role, '审批岗位') };
  if (direct) step.direct = true;
  if (roles.length) step.roles=roles;
  if (item.sign!==undefined && item.sign!=='any' && item.sign!=='all') throw new BadRequestException('请选择或签或会签。');
  if (item.sign==='all') step.sign='all';
  const ids = list(item.accountIds, 50, accountId);
  if (direct && !ids.length) throw new BadRequestException('请为节点「'+step.name+'」选择审批人。');
  if (ids.length) step.accountIds = ids;
  const modes = readFields(kind, item.fields, true);
  if (Object.keys(modes).length) step.fields = modes;
  if (item.returnTo === 'previous') {
    if (index === 0) throw new BadRequestException('首个审批节点只能驳回给发起人。');
    step.returnTo = 'previous';
  }
  const actions: Partial<Record<DecisionAction, NodeAction>> = {};
  for (const action of decisionActions) {
    const input = fields(fields(item.actions)[action]);
    if (!Object.keys(input).length) continue;
    const label = validName(input.label, '按钮名称');
    if (label.length > 24 || typeof input.enabled !== 'boolean' || typeof input.required !== 'boolean') {
      throw new BadRequestException('请设置有效的审批按钮及意见规则。');
    }
    actions[action] = { enabled: action === 'APPROVED' || input.enabled, label, required: input.required };
  }
  if (Object.keys(actions).length) step.actions = actions;
  return step;
}

export function parseFlowSettings(raw: unknown, kind: string, count: number): FlowSettings {
  const input = fields(raw);
  const start = fields(input.initiator);
  const roles = list(start.roles, 40, value => validCode(value, '发起角色'));
  const accountIds = list(start.accountIds, 50, accountId);
  const copies = list(input.copies, 16, value => {
    const item = fields(value);
    if (typeof item.after !== 'number' || !Number.isInteger(item.after) || item.after < 0 || item.after > count) {
      throw new BadRequestException('抄送节点位置无效。');
    }
    const accounts = list(item.accountIds, 50, accountId);
    const direct = item.direct === true;
    if (direct && !accounts.length) throw new BadRequestException('请为抄送节点选择接收人。');
    return {
      after: item.after, name: validName(item.name, '抄送节点名称'), role: direct ? '' : validCode(item.role, '抄送角色'),
      ...(direct ? {direct:true as const} : {}),
      ...(accounts.length ? { accountIds: accounts } : {}), fields: readFields(kind, item.fields, false),
    };
  });
  return { initiator: { roles, accountIds }, copies };
}
export function settingsOf(raw: unknown) {
  return fields(raw) as FlowSettings;
}
