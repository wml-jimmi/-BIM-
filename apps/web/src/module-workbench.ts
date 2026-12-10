export const workbenchTabs = [['', '数据表'], ['flow', '流程图'], ['overview', '统计']] as const;

type Entry = { title: string; description: string; page: string; query?: Record<string, string> };
type Metric = { label: string; kind?: string; status?: string[]; icon: string };
type Desk = { actions: Entry[]; metrics: Metric[]; tools?: Entry[]; distributionKind?: string };

export const workbenches: Record<string, Desk> = {
  foundation: {
    actions: [
      { title: '新增材料', description: '登记材料名称、规格和计量单位。', page: 'materials', query: { mode: 'submit' } },
      { title: '新增规范版本', description: '登记一个可引用的规范版本。', page: 'standards', query: { mode: 'submit' } },
      { title: '新增构件类型', description: '把构件类型与材料、规范版本建立关联。', page: 'components', query: { mode: 'submit' } },
    ],
    metrics: [
      { label: '材料', kind: '材料', icon: 'materials' }, { label: '规范版本', kind: '规范版本', icon: 'foundation' },
      { label: '构件类型', kind: '构件类型', icon: 'bim' },
    ],
  },
  bim: {
    actions: [
      { title: '导入 IFC / IFCZIP', description: '上传可交换模型，保存项目区域与模型版本。', page: 'convert', query: { mode: 'submit' } },
      { title: '上传 RVT', description: '接收 Revit 原件，按当前转换设置生成可浏览模型。', page: 'convert', query: { mode: 'submit', format: 'rvt' } },
    ],
    metrics: [
      { label: '可用模型', status: ['可用'], icon: 'bim' }, { label: '待转换或转换中', status: ['待转换', '转换中'], icon: 'workflow' },
      { label: '转换失败', status: ['转换失败'], icon: 'logs' },
    ],
    tools: [{ title: '项目模型库', description: '在任一模型版本打开三维或比较版本。', page: 'models' }],
  },
  workflow: {
    distributionKind: '成果版本',
    actions: [
      { title: '新建设计任务', description: '建立设计任务，作为各轮成果提交的归属。', page: 'tasks', query: { mode: 'submit' } },
      { title: '提交设计成果', description: '选择任务和模型版本，提交给审核人员。', page: 'submission', query: { mode: 'submit' } },
    ],
    metrics: [
      { label: '设计任务', kind: '设计任务', icon: 'projects' }, { label: '待审核成果', kind: '成果版本', status: ['待审核'], icon: 'workflow' },
      { label: '待发布成果', kind: '成果版本', status: ['待发布'], icon: 'foundation' }, { label: '当前发布成果', kind: '成果版本', status: ['已发布'], icon: 'construction' },
    ],
    tools: [{ title: '成果发布与归档', description: '发布审核通过的版本，查看已发布版本。', page: 'release' }],
  },
  construction: {
    distributionKind: '现场问题',
    actions: [
      { title: '登记现场问题', description: '将现场发现关联到对应成果和构件。', page: 'issues', query: { mode: 'submit' } },
      { title: '登记施工进度', description: '根据已发布成果新增一条进度记录。', page: 'progress', query: { mode: 'submit' } },
    ],
    metrics: [
      { label: '待处理问题', status: ['待处理'], icon: 'construction' }, { label: '处理中', status: ['处理中'], icon: 'workflow' },
      { label: '已处理问题', status: ['已处理'], icon: 'mobile' }, { label: '进度登记', kind: '进度登记', icon: 'overview' },
    ],
    tools: [{ title: '施工模型', description: '打开当前施工引用的设计模型与图纸。', page: 'model' },
      { title: '接收冲突检测结果', description: '关联成果、构件和检测来源，通过后可转现场问题。', page: 'clash' },
      { title: '施工模拟', description: '按日序安排工序并查看计划推进。', page: 'simulation' },
      { title: '施工记录与复核', description: '审批施工进度、整改、检测和模拟记录。', page: 'activity' },
      { title: '施工进度接收', description: '把外部进度按发布成果录入并送审。', page: 'sync' }],
  },
  materials: {
    actions: [{ title: '生成采购需求草稿', description: '从有算量的发布成果选取来源，再带出材料和设计量。', page: 'records', query: { kind: '设计算量' } },
      ...([['orders','采购单'],['receipts','到货入库'],['issue','领用出库'],['consume','实际消耗'],['return','余料退回']] as const)
        .map(([page,title]) => ({ title, description: '选择上游记录，填写本次发生数量并送审。', page, query: { mode: 'submit' } }))],
    tools: [{page:'orders', title:'采购与批次作业', description:'处理采购、到货、领用、消耗和退回。' },
      {page:'stock', title:'库存台账', description:'分别查看仓库可用、现场余量及累计消耗。' },
      {page:'trace', title:'批次追溯', description:'从批次回查采购单与施工去向。' }],
    metrics: [
      { label: '当前发布且已归档算量', status: ['已归档'], icon: 'bim' }, { label: '当前发布但待算量', status: ['待算量'], icon: 'workflow' },
      { label: '当前采购需求草稿', status: ['草稿'], icon: 'materials' },
    ],
  },
  mobile: {
    distributionKind: '现场反馈',
    actions: [{ title: '提交现场反馈', description: '填写问题，并关联发布成果或模型构件。', page: 'submit', query: { mode: 'submit' } }],
    metrics: [
      { label: '当前发布成果', kind: '发布成果', icon: 'foundation' }, { label: '待处理反馈', status: ['待处理'], icon: 'mobile' },
      { label: '处理中反馈', status: ['处理中'], icon: 'workflow' }, { label: '已处理反馈', status: ['已处理'], icon: 'construction' },
    ],
    tools: [{ title: '设计文件', description: '查看当前发布成果的模型与图纸。', page: 'files' },
      { title: '进度查询', description: '查看现场最新施工进度。', page: 'progress' }],
  },
  system: {
    actions: [{title:'创建账号', description:'登记独立的工作账号。', page:'users', query: {mode:'submit'}}],
    tools: ([['users','账号管理'],['access','角色权限与授权'],['config','审批流程配置'],['logs','操作日志'],['security','安全与密码'],['operations','运行与维护']] as const)
      .map(([page,title]) => ({page,title, description: page === 'config' ? '按项目和单据类型设置审批节点。' : ''})),
    metrics: [{ label: '运行中的服务', status: ['正常'], icon: 'system' }],
  },
};
