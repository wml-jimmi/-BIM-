// Injected by Vite from the root package.json.
declare const __PLATFORM_VERSION__: string;
export const platformVersion = 'V' + __PLATFORM_VERSION__;
export const generations = [
  {version:'V7.0.0',date:'2026-12-07',title:'幕墙智慧大屏与版本管理',items:['公司项目总览、单项目区域汇总和五个专题','施工工作包与工程量报量复核','本地模拟接口与来源标识']},
  {version:'第 6 代',date:'2026-12-07',title:'施工三维大屏与四套蓝色工作区',items:['BIM 单体大屏、任务与构件挂接','按任务数比较计划与实际，展示已复核进度','切换四套布局与品牌外观']},
  {version:'第 5 代',date:'2026-12-04',title:'独立发布、审批与现场执行',items:['设计任务待办、成果送审与独立发布','施工任务派发、采购验收与库存单据','现行版与历史引用可追查']},
  {version:'第 4 代',date:'2026-12-02 至 12-03',title:'业务工作区、流程配置与权限',items:['角色与区域权限、多节点审批及台账','系统总览、待办和项目回收','现场反馈与物料流程演练']},
  {version:'第 3 代',date:'2026-11-27 至 11-30',title:'工程量、RVT 转换与施工物料准备',items:['RVT 接收与转换队列、IFC 算量','施工进度历史、采购草稿及单据流水号']},
  {version:'第 2 代',date:'2026-11-26',title:'基础库、设计流程与 IFC',items:['材料、规范、构件类型管理','设计任务、成果与审查','IFC 预览与施工反馈']},
  {version:'第 1 代',date:'2026-11-26',title:'平台底座与项目范围',items:['本地服务与 PostgreSQL','项目、区域和样例数据']},
] as const;
