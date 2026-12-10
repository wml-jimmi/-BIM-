<script setup lang="ts">
import { computed } from 'vue';
import { useDesignScope } from './design';
import { guideLinkRoute, type GuideLink } from './project-guide';
import { showPage } from './session';
import DesignScopeBar from './DesignScopeBar.vue';
import FlowStep from './FlowStep.vue';
import UiIcon from './UiIcon.vue';

type Step = GuideLink & { title: string; note: string; icon?: string };
const { projects, areas, project, area, isScopeLoading, scopeError, changeProject, changeArea, loadScope } = useDesignScope();
const scope = computed(() => ({ project: project.value || undefined, area: area.value || undefined }));
const areaRoute = computed(() => project.value
  ? { name: 'project-areas', params: { code: project.value }, query: { area: area.value || undefined } }
  : { name: 'projects' });
function step(title: string, note: string, module: string, page: string, icon?: string, query?: Record<string,string>): Step {
  return { title, label: title, note, module, page, icon, query };
}
function link(item: Step) {
  if (item.module !== 'foundation' && (isScopeLoading.value || !project.value)) return;
  if (item.module !== 'foundation' && item.module !== 'system' && !area.value) return;
  return showPage(item.module, item.page, scope.value.project, scope.value.area) ? guideLinkRoute(item, scope.value) : undefined;
}
const preparation = [
  step('基础数据', '录入材料、规范和构件类型，关联类型所用的材料。', 'foundation', 'components', 'foundation'),
  step('审批配置', '管理员按表单配置审批节点，在节点直接指定审批人和抄送人。', 'system', 'config', 'system'),
];
const submission = step('设计成果与提交', '选择任务、BIM 版本和图纸，送审时把已确认算量保存为本版快照。', 'workflow', 'submission', 'workflow');
const stages = [
  step('导入与转换', 'IFC / IFCZIP 直接入库。RVT 转换可用后生成模型版本。', 'bim', 'convert', 'upload'),
  step('构件关联与算量', '把模型构件关联到基础库构件类型和材料，试算后确认工程量。', 'bim', 'components', 'link'),
  step('设计任务', '填写任务要求，分发给有该区域权限的设计负责人。', 'workflow', 'tasks', 'workflow'),
  submission,
];
const release = step('成果发布与归档', '送审通过后单独发起发布审批。发布审批通过才切换现行发布版。', 'workflow', 'release', 'check');
const site = [
  step('施工模型', '查看已发布成果及其引用的模型与图纸。', 'construction', 'model'),
  step('施工任务', '面向区域负责人分派任务。', 'construction', 'tasks'),
  step('施工日报', '登记当日完成内容、因素和现场附件，提交复核。', 'construction', 'daily'),
  step('施工进度', '登记进度，审核通过后更新现场进度。', 'construction', 'progress'),
  step('现场问题与整改', '记录问题、整改，复核通过后关闭。', 'construction', 'issues'),
];
const material = [
  step('设计算量清单', '读取发布时保留的已确认算量，按材料编码、规格及单位汇总设计量。', 'materials', 'quantities'),
  step('物料计划', '核对确认算量，保存计划数量和差异原因。', 'procurement', 'plan'),
  step('采购申请', '从计划提报，审批通过后可分批验收。', 'procurement', 'orders'),
  step('采购验收', '按已审批采购分批验收，合格且复核通过后入库。', 'procurement', 'receipts'),
  step('领用出库', '按批次领用，转为现场余量。', 'materials', 'issue'),
];
const materialMovements = [
  step('消耗登记', '从原领用单记实际用量和位置。', 'materials', 'consume'),
  step('退回入库', '按原领用单归还可用余料。', 'materials', 'return'),
];
const trace = step('库存台账与批次追溯', '核对仓库量、现场余量、累计实耗和材料去向。', 'materials', 'trace');
</script>

<template>
  <main class="main">
    <div class="content system-flow">
      <header class="system-flow-header panel">
        <div class="system-flow-heading">
          <span class="system-flow-emblem"><UiIcon name="flow" :size="24" /></span>
          <div><h1>系统整体工作流程</h1><p>选择测试范围，点击节点进入对应页面。</p></div>
        </div>
        <RouterLink class="button compact" :to="{ name:'workspace', query:scope }">返回项目总览</RouterLink>
      </header>
      <DesignScopeBar :projects="projects" :areas="areas" :project="project" :area="area" :busy="isScopeLoading"
        @project="changeProject" @area="changeArea" />
      <p v-if="scopeError" class="notice" role="alert">{{ scopeError }} <button type="button" @click="loadScope">重试</button></p>

      <section class="workflow-diagram" aria-label="系统整体工作流程图">
        <section class="flow-section panel">
          <h2>项目准备</h2>
          <div class="diagram-prep">
            <FlowStep title="项目与区域" note="业务记录关联到项目及区域，选择同一范围进行测试。" icon="projects" :to="areaRoute" />
            <FlowStep v-for="item in preparation" :key="item.title" :title="item.title" :note="item.note" :icon="item.icon" :to="link(item)" />
          </div>
        </section>

        <div class="diagram-down" aria-hidden="true"><UiIcon name="down" :size="17" /></div>
        <section class="flow-section panel">
          <h2>设计成果送审</h2>
          <ol class="diagram-core">
            <li v-for="item in stages" :key="item.title">
              <FlowStep :title="item.title" :note="item.note" :icon="item.icon" :to="link(item)" />
              <UiIcon name="arrow" class="diagram-next" :size="16" />
            </li>
            <li>
              <FlowStep title="逐级审核" note="各节点独立账号在「我的审批」逐级办理，全部通过后可申请发布。" icon="workflow" :to="{ name:'approvals' }" />
            </li>
          </ol>
          <div class="diagram-return">
            <UiIcon name="refresh" :size="15" /><strong>审核退回</strong>
            <span>按意见修改，必要时上传新版模型，然后</span>
            <RouterLink v-if="link(submission)" :to="link(submission)!">重新送审</RouterLink><span v-else>重新送审</span>
          </div>
        </section>

        <div class="diagram-down" aria-hidden="true"><UiIcon name="down" :size="17" /></div>
        <div class="diagram-published">
          <span class="publish-symbol"><UiIcon name="check" :size="20" /></span>
          <div>
            <h2>{{ release.title }}</h2>
            <p>{{ release.note }} 施工、采购和物料共同引用发布版。</p>
          </div>
          <RouterLink v-if="link(release)" class="button compact" :to="link(release)!">进入成果发布 <UiIcon name="arrow" :size="14" /></RouterLink>
        </div>

        <div class="diagram-branches">
          <section class="diagram-lane lane-site">
            <header><UiIcon name="construction" :size="19" /><div><h2>施工联动</h2><p>施工登记与复核</p></div></header>
            <ol class="diagram-vertical">
              <li v-for="item in site" :key="item.title"><FlowStep :title="item.title" :note="item.note" :to="link(item)" /></li>
            </ol>
          </section>
          <section class="diagram-lane lane-material">
            <header><UiIcon name="materials" :size="19" /><div><h2>采购与物料管理</h2><p>采购和出入库单据审批后生效</p></div></header>
            <ol class="diagram-vertical">
              <li v-for="item in material" :key="item.title"><FlowStep :title="item.title" :note="item.note" :to="link(item)" /></li>
            </ol>
            <div class="diagram-split">
              <FlowStep v-for="item in materialMovements" :key="item.title" :title="item.title" :note="item.note" :to="link(item)" />
            </div>
            <div class="diagram-down" aria-hidden="true"><UiIcon name="down" :size="16" /></div>
            <FlowStep :title="trace.title" :note="trace.note" :to="link(trace)" />
          </section>
        </div>
        <section class="diagram-feedback" aria-label="施工问题与修订">
          <UiIcon name="link" :size="17" />
          <p><strong>现场反馈闭环</strong> 现场问题和整改全部在施工问题台账追踪。涉及改图时，从现场问题发起设计修订，重新送审并发布，再复核关联问题。</p>
        </section>
      </section>
    </div>
  </main>
</template>

<style scoped>
.system-flow-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 14px; padding: 13px 15px; margin-bottom: 9px; }
.system-flow-heading { display: flex; align-items: center; gap: 10px; }
.system-flow-emblem { display: grid; place-items: center; width: 41px; height: 41px; border-radius: 9px; background: var(--blue-soft); color: var(--blue); }
.system-flow-heading h1 { font-size: clamp(21px, 2vw, 26px); }
.system-flow-heading p { margin: 3px 0 0; color: var(--muted); font-size: 12px; }
.workflow-diagram { margin-top: 11px; }
.flow-section { margin-bottom: 0; padding: 10px 12px; border-color: #dce6f1; }
.flow-section h2 { margin-bottom: 8px; font-size: 16px; }
.diagram-prep, .diagram-core { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 8px; }
.diagram-core { grid-template-columns: repeat(5, minmax(0,1fr)); gap: 21px; margin: 0; padding: 0; list-style: none; }
.diagram-core li { position: relative; display: flex; min-width: 0; }
.diagram-next { position: absolute; top: calc(50% - 8px); right: -19px; color: #7592c3; }
.diagram-down { display: grid; height: 22px; place-items: center; color: #5276b0; }
.diagram-return { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 6px; margin-top: 8px; padding: 5px 8px; border-radius: 6px; background: #fff5e7; color: #744f20; font-size: 12px; }
.diagram-return a { text-decoration: underline; font-weight: 650; }
.diagram-published { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 9px; background: #0e216c; color: #fff; }
.diagram-published h2 { color: inherit; font-size: 16px; }
.diagram-published p { margin: 2px 0 0; color: #e3edff; font-size: 12px; }
.diagram-published .button { margin-left: auto; white-space: nowrap; }
.publish-symbol { display: grid; place-items: center; flex: 0 0 34px; height: 34px; border-radius: 8px; color: #fff; background: #ffffff25; }

.diagram-branches { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.35fr) minmax(0,1fr); gap: 11px; position: relative; padding-top: 25px; }
.diagram-branches::before { content: ""; position: absolute; top: 0; left: 50%; width: 1px; height: 12px; background: #95a9c9; }
.diagram-branches::after { content: ""; position: absolute; top: 12px; left: 15%; right: 15%; border-top: 1px solid #95a9c9; }
.diagram-lane { position: relative; padding: 9px 9px 10px; border: 1px solid #dce6f1; border-radius: 9px; background: #f5f8ff; }
.diagram-lane::before { content: ""; position: absolute; top: -14px; left: 50%; width: 1px; height: 13px; background: #95a9c9; }
.diagram-lane header { display: flex; align-items: start; gap: 7px; padding: 0 3px 7px; color: var(--lane-color); }
.diagram-lane header svg { margin-top: 2px; }
.diagram-lane header h2 { font-size: 15px; color: inherit; }
.diagram-lane header p { margin: 2px 0 0; color: var(--muted); font-size: 11.5px; }
.lane-site { --lane-color: #29599a; }
.lane-material { --lane-color: #28694d; background: #f3f8f5; border-color: #d8e8df; }
.lane-field { --lane-color: #554591; background: #f6f4fb; border-color: #e4dff1; }
.diagram-vertical { display: grid; gap: 13px; margin: 0; padding: 0; list-style: none; }
.diagram-vertical li { position: relative; }
.diagram-vertical li:not(:last-child)::after {
  content: ""; position: absolute; left: calc(50% - 3px); bottom: -9px;
  width: 6px; height: 6px; border-right: 1px solid #8a9cbb; border-bottom: 1px solid #8a9cbb; transform: rotate(45deg);
}
.diagram-split { position: relative; display: grid; grid-template-columns: 1fr 1fr; gap: 7px; padding-top: 15px; }
.diagram-split::before { content: ""; position: absolute; top: 0; left: 50%; height: 8px; border-left: 1px solid #91a99d; }
.diagram-split::after { content: ""; position: absolute; top: 8px; left: 25%; right: 25%; height: 6px; border: 1px solid #91a99d; border-bottom: none; pointer-events: none; }
.diagram-feedback { display: flex; align-items: center; gap: 7px; margin-top: 10px; padding: 8px 10px; border: 1px dashed #c5d4e9; border-radius: 8px; background: #fafbff; color: #3f5277; font-size: 12px; }
.diagram-feedback p { margin: 0; }
@media (max-width: 1080px) {
  .diagram-core { grid-template-columns: 1fr; gap: 18px; }
  .diagram-next { top: auto; right: calc(50% - 8px); bottom: -17px; transform: rotate(90deg); }
}
@media (max-width: 750px) {
  .diagram-prep, .diagram-branches { grid-template-columns: 1fr; }
  .diagram-branches { padding-top: 12px; }
  .diagram-branches::before, .diagram-branches::after, .diagram-lane::before { display: none; }
  .diagram-published { flex-wrap: wrap; }
  .diagram-published .button { margin-left: 43px; }
}
</style>
