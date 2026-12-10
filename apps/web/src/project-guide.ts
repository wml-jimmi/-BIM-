export type AreaReadiness = {
  models: number;
  tasks: number;
  converting: number;
  pendingReview: number;
  pendingRelease: number;
  published: number;
  takeoffs: number;
  drafts: number;
  openIssues: number;
  sample?: { id: string; title: string; version: number; hasTakeoff: boolean; hasDraft: boolean };
};

export type GuideLink = {
  label: string;
  module: string;
  page?: string;
  query?: Record<string, string>;
};
export function guideLinkRoute(link: GuideLink, scope: { project?: string; area?: string } = {}) {
  return { name: 'module', params: { moduleKey: link.module, pageKey: link.page ?? '' }, query: { ...scope, ...link.query } };
}
type GuideStep = GuideLink & { instruction: string; result: string };
type Guide = { role: string; needs: string; output: string; steps: GuideStep[] };

export const phases = [
  { title: '项目与区域', description: '建立工作范围', module: 'projects' },
  { title: 'BIM 模型准备', description: '导入、关联与算量', module: 'bim' },
  { title: '成果审批发布', description: '送审、审核与归档', module: 'workflow' },
  { title: '发布后协作', description: '施工、物料与现场反馈', module: 'construction' },
] as const;

export function phaseOf(module: string): number {
  if (module === 'projects') return 0;
  if (module === 'bim') return 1;
  if (module === 'workflow') return 2;
  if (['construction', 'materials', 'procurement'].includes(module)) return 3;
  return -1;
}

export const postRelease: GuideLink[] = [
  { label: '施工联动', module: 'construction' },
  { label: '物料管理', module: 'materials' },
];

const newTask = { label: '新建设计任务', module: 'workflow', page: 'tasks', query: { mode: 'submit' } };
const send = { label: '提交设计成果', module: 'workflow', page: 'submission', query: { mode: 'submit' } };
const release = { label: '发起发布申请', module: 'workflow', page: 'release', query: { queue: 'publish' } };
const released = { label: '查看已发布成果', module: 'workflow', page: 'release', query: { status: 'PUBLISHED' } };
const importModel = { label: '导入模型', module: 'bim', page: 'intake' };
const readyModels = { label: '选择可用模型', module: 'bim', page: 'records', query: { status: '可用' } };
const converting = { label: '查看模型转换记录', module: 'bim', page: 'records', query: { kind: 'RVT 接收', status: '待转换|转换中' } };
const progress = { label: '登记施工进度', module: 'construction', page: 'progress', query: { mode: 'submit' } };
const issue = { label: '登记现场问题', module: 'construction', page: 'issues', query: { mode: 'submit' } };
const handleIssues = { label: '处理现场问题', module: 'construction', page: 'issues', query: { status: 'OPEN' } };
const quantity = { label: '核对发布版算量', module: 'materials', page: 'records', query: { kind: '设计算量', status: '已归档' } };
const draft = { label: '查看采购需求草稿', module: 'materials', page: 'records', query: { kind: '采购需求', status: '草稿' } };

export const guides: Record<string, Guide> = {
  foundation: {
    role: '维护全平台共用的材料、规范版本和构件类型，让 BIM 构件关联与算量有统一依据。',
    needs: '先准备材料的编码、规格、单位，以及规范的编号和版本。资料可供多个项目共用。',
    output: '在构件类型中关联材料和规范后，可到 BIM 模型的「构件关联与算量」按类型引用。',
    steps: [
      { label: '新增材料', module: 'foundation', page: 'materials', query: { mode: 'submit' }, instruction: '填写编码、名称和计量单位，按需要补充规格。', result: '保存后进入材料库。' },
      { label: '新增规范版本', module: 'foundation', page: 'standards', query: { mode: 'submit' }, instruction: '填写规范编号、名称和版本。', result: '该版本可被构件类型引用。' },
      { label: '新增构件类型', module: 'foundation', page: 'components', query: { mode: 'submit' }, instruction: '填写类型编码和名称，再勾选适用的材料和规范。', result: '后续在 BIM 中给实际构件指定该类型。' },
    ],
  },
  bim: {
    role: '把模型归入当前项目区域，确定用于送审的模型版本，并按构件和材料核对工程量。',
    needs: '先选择项目和区域。准备 IFC、IFCZIP 或 RVT 文件。需要算量时，先在基础数据录入对应的构件类型和材料。',
    output: '可用模型可随成果送审。已确认的 BIM 算量在成果发布时归档，供物料管理读取。',
    steps: [
      { ...importModel, instruction: '按文件格式选入口，填写模型编码、名称和版本。体验时可点「使用 IFC 样例」带出文件与信息。更新同一个模型时沿用编码并填写新版本。', result: 'IFC 可直接入库，RVT 在转换可用后进入模型库。' },
      { ...readyModels, instruction: '打开一条模型记录，先看三维，再点「构件关联与算量」。选构件类型及所用材料、工程量字段，试算后核对并确认。', result: '保存的是此模型版本的算量依据。' },
      { ...send, label: '进入成果送审', instruction: '也可从模型详情点「用于成果送审」，在流程管控选择任务。', result: '模型随成果进入审核，发布后才供施工和物料引用。' },
    ],
  },
  workflow: {
    role: '把模型、图纸和设计说明组成成果，记录送审、退回、通过和发布，让下游使用明确的发布版本。',
    needs: '在同一项目和区域准备可用 BIM 模型。一个任务可提交多个成果版本，每次选用本轮的模型版本。',
    output: '发布后，同一个成果版本可供施工看模型、物料核对归档算量和现场问题处理。',
    steps: [
      { ...newTask, instruction: '填写任务名称、任务要求、交付要求，并选择本区域设计负责人。', result: '为本区域的负责人分发任务，在「我的审批」中办理。' },
      { ...send, instruction: '选择成果所属任务，填写成果名称，勾选模型版本。PDF 图纸与说明可选。', result: '确认后进入待审核。' },
      { ...release, instruction: '打开可申请发布的成果，核对当前版和拟发布版后送审。', result: '从已发布的记录详情可直接进入施工、算量和现场文件。' },
    ],
  },
  construction: {
    role: '依据已发布成果组织现场施工，按版本记录进度，并跟踪现场反馈和整改。',
    needs: '先在流程管控发布对应区域的成果。施工记录引用同一发布版本。',
    output: '每次进度登记留在施工数据表，复核后更新生效进度。整改结果回到对应的现场反馈记录。',
    steps: [
      { label: '查看施工引用的成果', module: 'construction', page: 'records', query: { kind: '发布成果' }, instruction: '按名称和版本找到目标成果，打开关联模型或图纸。', result: '确认现场使用的是当前发布版本。' },
      { ...progress, instruction: '选择已发布成果，填本次进度百分比，可补充施工说明。', result: '保存后可查看本次登记，审批通过后，施工页显示最新生效进度。' },
      { ...issue, instruction: '填写标题与现场情况，可关联具体构件。', result: '产生一条待处理问题。' },
      { ...handleIssues, instruction: '打开对应问题，点「开始处理」，完成后填写结果并提交。', result: '现场问题详情保留整改和复核结果。' },
    ],
  },
  materials: {
    role: '从已发布成果读取 BIM 算量，核对材料需求、构件来源和采购数量。',
    needs: 'BIM 模型先确认算量，再随成果发布。发布时没有归档算量的成果，需要确认算量后发布新版。',
    output: '采购需求草稿绑定成果版本，保留设计量和调整原因。审批后的采购单可继续到货、按批次领用、登记消耗或退回。',
    steps: [
      { ...quantity, instruction: '在数据表选中有归档算量的成果，打开「查看构件算量明细」。', result: '可展开材料查看对应的模型、构件和 IFC 工程量。' },
      { ...quantity, label: '从算量生成或回查采购需求', instruction: '在算量明细点击「生成采购需求草稿」。已有草稿可直接打开。需要调整数量时，在草稿中填写原因并保存。', result: '采购需求与原设计算量分开保存，可回到同一成果追溯。' },
    ],
  },
  system: {
    role: '统一维护账号、权限与审批配置，核对关键操作和服务运行状态。',
    needs: '启动本机应用与数据库服务。',
    output: '管理员可维护账号、角色、项目区域授权、审批配置和日志。',
    steps: [{ label: '查看运行状态', module: 'system', page: 'records', instruction: '打开服务记录查看名称与用途。', result: '确认当前服务是否正常。' }],
  },
};

type Recommendation = GuideLink & { reason: string };
export function recommend(module: string, data?: AreaReadiness): Recommendation | undefined {
  if (!data) return;
  const next = (link: GuideLink, reason: string): Recommendation => ({ ...link, reason });
  if (module === 'bim') {
    if (!data.models && data.converting) return next(converting, '当前还没有可用模型，已有 RVT 接收记录可查看转换。');
    return data.models ? next(readyModels, '已有可用模型。可核对构件、确认算量或用于成果送审。') : next(importModel, '当前区域还没有可用模型。先上传项目模型。');
  }
  if (module === 'workflow') {
    if (data.pendingRelease) return next(release, '区域内有审核通过的成果，发布后施工、采购和物料可引用。');
    if (!data.models) return next(importModel, '当前区域没有可送审的模型。先完成模型导入。');
    if (!data.tasks) return next(newTask, '当前区域已有可用模型，可以新建设计任务。');
    if (data.published) return next(released, '已有发布成果。打开对应版本，可继续到施工、算量或现场文件。');
    return next(send, '任务和模型已就绪，可以提交设计成果。');
  }
  if (!data.published && ['construction', 'materials', 'procurement'].includes(module)) {
    return next({ module: 'workflow', label: '到流程管控准备发布' }, '当前区域还没有已发布成果，先完成送审、审核与发布。');
  }
  if (module === 'construction') return data.openIssues
    ? next(handleIssues, '当前区域还有未关闭的现场问题，可打开问题完成处理或记录整改结果。')
    : next(progress, '区域内已有发布成果，可以登记本次施工进度。');
  if (module === 'materials') {
    if (data.drafts) return next(draft, '已有采购需求草稿，打开记录可核对数量、调整原因和来源。');
    if (data.takeoffs) return next(quantity, '已有发布版算量，可核对材料用量并生成采购需求。');
    return next({ module: 'bim', label: '回 BIM 核对与确认算量' }, '当前发布成果没有已归档算量。确认 BIM 算量后，需要随新版成果发布。');
  }
}

export const operationHelp: Record<string, string> = {
  'foundation/materials': '计量单位用于 BIM 换算和采购汇总。保存后，在数据表打开同一条材料记录核对。',
  'foundation/standards': '编号与版本共同区分一项规范。保存后，可在构件类型中引用该版本。',
  'foundation/components': '先录入要关联的材料和规范，再在此处勾选。保存后，到 BIM 给实际构件指定该类型。',
  'bim/convert': '先选文件格式，再填编码、名称和版本。更新同一模型时沿用编码、递增版本。入库后打开三维，按需要做构件关联与算量。',
  'bim/components': '选一个构件，关联基础库的构件类型，再按材料选工程量字段。核对试算结果后确认；需要给下游使用时，随成果发布。',
  'workflow/tasks': '填写任务要求并选择区域内的负责人，保存并分发后由负责人从待办送审。',
  'workflow/submission': '先选任务，再填成果名称并勾选本轮模型版本。说明与 PDF 图纸选填。确认送审后，在成果记录追踪审核。',
  'workflow/release': '选择可申请发布的成果，核对版本和算量，提交独立发布审批。',
  'construction/issue-submit': '选择已发布成果，填写问题标题和描述。关联构件选填。保存后在「现场问题」记录中处理。',
  'construction/issues': '打开一条现场问题，先开始处理，再填写处理结果并完成。问题详情保留该版本、构件、照片和整改复核。',
  'construction/progress': '选已发布成果，填写 0–100 的进度和可选说明。每次保存新增一条记录，现场端显示最新进度。',
  'materials/quantities': '参考当前成果版本，展开材料核对来源和设计量。确认后从本页生成采购需求草稿。',
  'materials/purchases': '需要调整时点击「编辑采购需求」，填写需求量。若与设计量不同，说明调整原因。保存后可从草稿回查来源算量。',
};
