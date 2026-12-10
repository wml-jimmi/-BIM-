<script setup lang="ts">
import { computed } from 'vue';
import { guideLinkRoute, type GuideLink } from './project-guide';
import { showPage } from './session';
import UiIcon from './UiIcon.vue';
import './document-ui.css';

const props = defineProps<{ module: string; scope: { project?: string; area?: string } }>();
type Node = GuideLink & { who: string; output: string };
type Lane = { label: string; condition: string; nodes: Node[] };
const node = (label: string, module: string, page: string, who: string, output: string, query?: Record<string, string>): Node =>
  ({ label, module, page, who, output, query });

const model = node('模型版本','bim','models','设计师','可用于三维与送审');
const send = node('组包送审','workflow','submission','设计师','待审核成果版本');
const release = node('发布与归档','workflow','release','项目技术负责人','版本、图纸与算量快照');
const site = node('现场问题','construction','issues','施工员','待处理或处理中');
const rectify = node('整改复核','construction','activity','施工经理','通过后关闭问题');
const quantities = node('发布版算量','materials','quantities','材料员','材料、构件及设计量');
const issue = node('领用出库','materials','issue','材料员与物资主管','仓库扣减、现场增加');
const stock = node('库存台账','materials','stock','材料员','仓库量与现场余量');

const flows: Record<string, Lane[]> = {
  foundation: [
    { label:'建立基础资料', condition:'材料库与规范库可分别维护', nodes:[
      node('材料库','foundation','materials','管理员','材料编码、规格、单位'),
      node('规范库','foundation','standards','管理员','规范编号及版本'),
      node('构件类型库','foundation','components','管理员','材料与规范引用'),
      node('构件关联','bim','components','设计师','模型构件关联类型'),
    ] },
  ],
  bim: [
    { label:'IFC 直接导入', condition:'IFC 或标准 IFCZIP', nodes:[
      node('导入模型','bim','convert','设计师','解析 IFC 构件',{format:'ifc'}), model,
      node('三维浏览','bim','viewer','设计师','核对几何、构件与属性'),
    ] },
    { label:'RVT 接收和转换', condition:'转换成功或补交同源 IFC 才可浏览', nodes:[
      node('接收与转换','bim','convert','设计师','留存原件与转换记录',{format:'rvt'}), model,
      node('三维浏览','bim','viewer','设计师','核对转换后的模型'),
    ] },
    { label:'用于设计成果', condition:'选定本轮送审的模型版本', nodes:[
      model, node('构件关联与算量','bim','components','设计师','确认字段、来源与用量'), send,
    ] },
  ],
  workflow: [
    { label:'从任务到发布', condition:'审批顺序以当前项目配置为准', nodes:[
      node('设计任务','workflow','tasks','设计师','任务及项目流水号'), send,
      node('逐级审核','workflow','reviews','专业工程师 → 设计负责人','通过后待发布'), release,
    ] },
    { label:'退回再提交', condition:'任一审核节点选择退回', nodes:[
      node('退回意见','workflow','records','审批人','保留版本和意见',{kind:'成果版本',status:'已退回'}), send,
      node('重新审批','workflow','reviews','配置的审核账号','新版重新走审批'),
    ] },
    { label:'发布后的去向', condition:'施工和采购引用同一发布版', nodes:[
      node('施工模型','construction','model','施工人员','按发布版查图和模型'),
      quantities, node('物料计划','procurement','plan','材料员','编制计划量与差异原因'),
    ] },
  ],
  construction: [
    { label:'进度登记与复核', condition:'选择已经发布的成果版本', nodes:[
      node('施工模型','construction','model','施工员','核对对应成果版本'),
      node('进度登记','construction','progress','施工员','进度百分比与说明'),
      node('施工复核','construction','activity','施工经理','通过后更新当前进度'),
      node('施工日报','construction','daily','施工员','记录施工进展与现场因素'),
    ] },
    { label:'检测与整改', condition:'已复核的检测结果可转成现场问题', nodes:[
      node('检测结果','construction','clash','施工登记与复核','报告来源与问题描述'), site, rectify,
    ] },
    { label:'涉及设计变更', condition:'修订成果发布后才能提交关联问题的整改复核', nodes:[
      site, node('设计修订任务','workflow','tasks','施工员发起、设计师提交','引用原现场问题'), release, rectify,
    ] },
    { label:'施工模拟', condition:'按计划日序回放', nodes:[
      node('工序与日序','construction','simulation','施工员','工序计划记录'),
      node('审批后查看','construction','simulation','施工经理','按相对日序查看工序演进'),
    ] },
  ],
  procurement: [
    { label:'从设计算量到采购验收', condition:'计划按已发布成果编制，采购申请和验收按批次送审', nodes:[
      quantities, node('物料计划','procurement','plan','材料员','计划量与差异原因'),
      node('采购申请','procurement','orders','材料员与物资主管','计划行可分次申请'),
      node('采购验收','procurement','receipts','材料员与物资主管','记到货量、结论和附件，合格生效后形成库存批次'),
    ] },
    { label:'其他来源入库', condition:'使用基础资料库的材料、规格和单位', nodes:[
      node('其他入库','procurement','other-receipt','材料员与物资主管','记录实际来源、数量、批次和原因'), stock,
    ] },
  ],
  materials: [
    { label:'领用与消耗', condition:'领用选择已生效入库批次，消耗引用原领用单', nodes:[
      stock, issue, node('消耗登记','materials','consume','材料员与物资主管','减少现场余量，增加累计实耗'),
    ] },
    { label:'余料退回', condition:'退回引用原领用单', nodes:[
      issue, node('退回','materials','return','材料员与物资主管','减少现场余量，增加原批次仓库量'), stock,
    ] },
    { label:'盘点与调度', condition:'审批通过后过账，同一次调度同步更新调出和调入', nodes:[
      stock, node('库存盘点','materials','count','材料员与物资主管','核对账面量、实际量和差额'),
      node('调度','materials','transfer','材料员与物资主管','调出批次扣减，调入范围新增入库批次'),
    ] },
    { label:'批次回查', condition:'从库存量追溯来源和去向', nodes:[
      stock, node('批次追溯','materials','trace','材料员','查看关联单据与流水'),
    ] },
  ],
  system: [
    { label:'审批准备', condition:'授权范围与当前环节决定谁能审批', nodes:[
      node('用户管理','system','users','管理员','启用可协作账号'),
      node('角色与访问范围','system','access','管理员','项目与区域授权'),
      node('审批配置','system','config','管理员','明确节点、顺序与角色'),
      node('操作日志','system','logs','管理员','回查账号与关键变更'),
    ] },
    { label:'平台维护', condition:'按需检查', nodes:[
      node('安全管控','system','security','管理员','账号密码与会话设置'),
      node('运行与维护','system','operations','管理员','核对 API 和数据库'),
    ] },
  ],
};
const lanes = computed(() => flows[props.module] ?? []);
</script>

<template>
  <section class="panel process-map" aria-label="模块流程图">
    <header class="flow-heading">
      <h2>模块流程图</h2><p>每张卡片标明操作角色与产生的数据。点击卡片进入对应页面。</p>
    </header>
    <section v-for="lane in lanes" :key="lane.label" class="flow-lane">
      <div class="flow-lane-heading"><h3>{{ lane.label }}</h3><span>{{ lane.condition }}</span></div>
      <ol class="flow-steps" :class="{ 'flow-parallel': lane.label === '发布后的去向' }" :style="{ '--steps': lane.nodes.length }">
        <li v-for="(item, index) in lane.nodes" :key="item.label">
          <component :is="showPage(item.module,item.page,scope.project,scope.area) ? 'RouterLink' : 'div'" class="flow-step-card"
            :class="{ 'flow-locked': !showPage(item.module,item.page,scope.project,scope.area) }"
            v-bind="showPage(item.module,item.page,scope.project,scope.area) ? { to: guideLinkRoute(item, scope) } : { title: '当前账号无此模块权限' }">
            <span class="flow-index" v-if="lane.label !== '发布后的去向'">{{ index + 1 }}</span>
            <strong>{{ item.label }}</strong>
            <small>{{ item.who }}</small>
            <span class="flow-output">{{ item.output }}</span>
          </component>
          <UiIcon v-if="index < lane.nodes.length - 1 && lane.label !== '发布后的去向'" class="flow-arrow" name="arrow" :size="16" />
        </li>
      </ol>
    </section>
  </section>
</template>

<style scoped>
.process-map { padding: 15px; background: #fff; }
.flow-heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 11px; margin-bottom: 12px; }
.flow-heading p { margin: 0; color: var(--muted); font-size: 12px; }
.flow-lane + .flow-lane { margin-top: 13px; border-top: 1px solid var(--line); padding-top: 11px; }
.flow-lane-heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 10px; margin-bottom: 8px; }
.flow-lane-heading span { color: var(--muted); font-size: 12px; }
.flow-steps { display: grid; grid-template-columns: repeat(var(--steps), minmax(0, 1fr)); gap: 22px; padding: 0; margin: 0; list-style: none; }
.flow-steps > li { position: relative; display: flex; min-width: 0; }
.flow-parallel { gap: 10px; }
.flow-step-card { display: flex; flex-direction: column; gap: 3px; width: 100%; padding: 9px; border: 1px solid #d2dbee; border-radius: 7px; background: #f7f9ff; color: var(--blue); }
a.flow-step-card:hover { border-color: #7a92ce; background: var(--blue-soft); }
.flow-step-card strong { font-size: 13px; line-height: 1.4; }
.flow-index { color: var(--blue-mid); font-weight: 650; font-size: 11px; }
.flow-output { font-size: 12px; color: var(--ink); }
.flow-locked { color: var(--muted); background: var(--surface-soft); border-color: var(--line); }
.flow-arrow { position: absolute; top: calc(50% - 8px); right: -19px; color: var(--blue-mid); }
@media (max-width: 680px) {
  .flow-steps { grid-template-columns: minmax(0, 1fr); gap: 19px; }
  .flow-parallel { gap: 7px; }
  .flow-step-card { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: baseline; gap: 2px 8px; }
  .flow-step-card small, .flow-output { grid-column: 2; }
  .flow-parallel .flow-step-card { display: flex; }
  .flow-arrow { top: auto; right: calc(50% - 8px); bottom: -18px; transform: rotate(90deg); }
}
</style>
