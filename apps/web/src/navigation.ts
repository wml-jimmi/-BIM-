type Page = readonly [key: string, title: string];
type BusinessModule = {
  key: string;
  title: string;
  description: string;
  next: string;
  pages: readonly Page[];
  demo?: { label: string; hash: string };
};

export const constructionDashboardPage='project-cockpit';

export const modules: BusinessModule[] = [
  {
    key: 'foundation', title: '基础数据',
    description: '管理可复用的材料、规范和构件类型，为设计与物料提供统一引用。',
    next: '维护材料和规范，再通过构件类型供 BIM 关联与算量引用。',
    pages: [['materials','材料库'],['standards','规范库'],['components','构件类型库']],
  },
  {
    key: 'bim', title: 'BIM 模型管理',
    description: '接收 RVT 或导入 IFC，管理版本、三维、构件关联和数据输出。',
    next: '可用的模型版本进入流程管控，随图纸一起送审。',
    pages: [['models','项目模型库'],['convert','导入与转换'],['viewer','三维模型浏览'],['versions','模型版本管理'],['components','构件关联'],['export','模型数据输出']],
    demo: { label: '查看模型版本与构件样例', hash: '#deliverables' },
  },
  {
    key: 'workflow', title: '流程管控',
    description: '从设计任务、成果提交到逐级审批、退回重提和发布。',
    next: '施工查看已发布成果，物料关联该成果版本作为算量依据。',
    pages: [['tasks','设计任务与进度'],['submission','设计成果与提交'],['release','成果发布与归档']],
  },
  {
    key: 'construction', title: '施工联动',
    description: '依据发布成果查看模型，关联现场进度、冲突和整改记录。',
    next: '根据发布版登记和复核施工任务、进度、日报与整改。',
    pages: [['portfolio','公司项目总览'],[constructionDashboardPage,'项目数字驾驶舱'],['tasks','施工任务'],['progress','施工进度'],['daily','施工日报'],['activity','施工记录与复核'],['issues','现场问题与整改']],
  },
  {
    key: 'procurement', title: '采购管理',
    description: '从发布成果生成物料计划，办理采购申请、验收和其他入库。',
    next: '已生效的验收与其他入库增加相应批次库存。',
    pages: [['plan','物料计划'],['orders','采购申请'],['receipts','采购验收'],['other-receipt','其他入库']],
  },
  {
    key: 'materials', title: '物料管理',
    description: '按项目、区域和发布成果核对物料、批次、账面量和现场用量。',
    next: '从库存批次领用，从领用记录消耗或退回，按实际库存复核盘点和调度。',
    pages: [['overview','物料与库存'],['issue','领用'],['consume','消耗登记'],['return','退回'],['count','库存盘点'],['transfer','调度']],
  },
  {
    key: 'system', title: '系统管理',
    description: '统一管理用户、项目访问、配置和关键操作记录。',
    next: '共用账号、配置和日志服务于各业务模块及终端。',
    pages: [['users','用户管理'],['access','角色与访问范围'],['config','审批配置'],['logs','日志管理'],['security','安全管控'],['operations','运行与维护'],['version','平台版本记录'],['integrations','外部接口样例']],
  },
];

