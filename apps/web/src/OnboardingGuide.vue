<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { showModule } from './session';
import SubmissionDialog from './SubmissionDialog.vue';
import UiIcon from './UiIcon.vue';

const props = defineProps<{ open: boolean; scope: { project?: string; area?: string } }>();
const emit = defineEmits<{ close: [] }>();
const steps = [
  { icon: 'projects', title: '先选项目与区域', text: '在「项目与区域」确认施工位置。进入模块后，项目筛选和左侧项目卡片显示你正在处理的范围。',
    output: '后续的模型、成果和现场记录都按这个范围归档。', action: '打开项目与区域', path: '/projects' },
  { icon: 'bim', title: '准备基础资料与 BIM', text: '先在材料库和构件类型库备好引用。进入 BIM 的「导入与转换」，上传模型后查看三维，再做构件关联与试算。',
    output: '可用模型版本用于送审，已确认的算量可随成果归档。', action: '打开导入与转换', module: 'bim', path: '/modules/bim/convert' },
  { icon: 'workflow', title: '提交、审批与发布', text: '设计账号创建任务并提交成果。其他审核账号从左侧「我的审批」逐级处理，发布人最后到「成果发布与归档」发布。',
    output: '退回会保留意见，独立发布审批通过后形成施工、采购和物料共同使用的成果版本。', action: '打开设计任务', module: 'workflow', path: '/modules/workflow/tasks' },
  { icon: 'construction', title: '处理施工和现场反馈', text: '施工人员基于发布版登记进度、处理问题，并在现场问题详情回查整改和复核结果。',
    output: '进度经复核后同步，现场反馈与施工端对应同一条问题记录。', action: '打开施工联动', module: 'construction', path: '/modules/construction' },
  { icon: 'materials', title: '追踪材料到现场', text: '从发布版算量生成采购需求，按审批后的单据办理到货、领用、消耗和退回。',
    output: '库存和现场余量随生效单据更新，可按批次追溯。', action: '打开物料台账', module: 'materials', path: '/modules/materials/stock' },
];
const index = ref(0);
const heading = ref<HTMLHeadingElement>();
const step = computed(() => steps[index.value]);
watch(() => props.open, (open) => { if (open) index.value = 0; });
function move(offset: number) {
  index.value += offset;
  void nextTick(() => heading.value?.focus());
}
</script>

<template>
  <SubmissionDialog :open="open" title="新手使用引导" close-label="关闭新手引导" @close="emit('close')">
    <div class="guide-dialog-body">
      <div class="guide-progress">
        <span>第 {{ index + 1 }} 步 / 共 {{ steps.length }} 步</span>
        <progress :value="index + 1" :max="steps.length" aria-label="使用引导进度"></progress>
      </div>
      <div class="guide-dialog-step">
        <span class="guide-step-icon"><UiIcon :name="step.icon" :size="22" /></span>
        <div>
          <h3 ref="heading" tabindex="-1">{{ step.title }}</h3>
          <p>{{ step.text }}</p>
          <p class="guide-step-output">{{ step.output }}</p>
          <RouterLink v-if="!step.module || showModule(step.module)" class="guide-open-page" :to="{ path: step.path, query: step.module ? scope : {} }" @click="emit('close')">
            {{ step.action }} <UiIcon name="arrow" :size="15" />
          </RouterLink>
        </div>
      </div>
      <div class="guide-dialog-actions">
        <button type="button" class="button compact" @click="emit('close')">跳过引导</button>
        <div>
          <button v-if="index" type="button" class="button compact" @click="move(-1)">上一步</button>
          <button v-if="index < steps.length - 1" type="button" class="button primary compact" @click="move(1)">下一步</button>
          <button v-else type="button" class="button primary compact" @click="emit('close')">开始使用</button>
        </div>
      </div>
    </div>
  </SubmissionDialog>
</template>

<style scoped>
.guide-dialog-body { color: var(--ink); }
.guide-progress { display: flex; flex-wrap: wrap; gap: 7px 14px; align-items: center; font-size: 12px; font-weight: 650; }
.guide-progress progress { flex: 1 1 100px; accent-color: var(--blue); height: 8px; }
.guide-dialog-step { display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: 11px; margin-block: 14px; padding: 14px; border: 1px solid var(--cream-line); border-radius: 9px; background: #fffbf3; }
.guide-step-icon { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 8px; background: var(--blue-soft); color: var(--blue); }
.guide-dialog-step h3 { font-size: 19px; }
.guide-dialog-step p { margin: 6px 0; }
.guide-step-output { color: var(--muted); font-size: 13px; }
.guide-open-page { display: inline-flex; gap: 5px; align-items: center; margin-top: 7px; color: var(--blue); font-weight: 650; }
.guide-open-page:hover { text-decoration: underline; }
.guide-dialog-actions, .guide-dialog-actions > div { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; justify-content: space-between; }
@media (max-width: 480px) { .guide-dialog-step { grid-template-columns: minmax(0,1fr); } }
</style>
