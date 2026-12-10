<script setup lang="ts">
import { computed } from 'vue';
import { phaseOf, phases, postRelease, type AreaReadiness, type GuideLink } from './project-guide';
import UiIcon from './UiIcon.vue';
import './project-guide.css';

const props = defineProps<{ module: string; project?: string; area?: string; readiness?: AreaReadiness }>();
const active = computed(() => phaseOf(props.module));
const captions = computed(() => {
  const data = props.readiness;
  return [
    props.area ? '工作范围已选定' : phases[0].description,
    data ? data.models + ' 个可用模型版本' : phases[1].description,
    data ? data.published + ' 个已发布 · ' + (data.pendingReview + data.pendingRelease) + ' 个待审核或发布' : phases[2].description,
    phases[3].description,
  ];
});
function target(link: Pick<GuideLink, 'module' | 'page'>) {
  if (link.module === 'projects') return props.project
    ? { name: 'project-areas', params: { code: props.project }, query: { area: props.area || undefined }, hash: '#area-workspace' }
    : { path: '/projects' };
  return {
    name: 'module', params: { moduleKey: link.module, pageKey: link.page ?? '' },
    query: { project: props.project || undefined, area: props.area || undefined },
  };
}
</script>

<template>
  <section class="panel project-phases" aria-label="项目业务阶段">
    <div class="phase-heading">
      <h2>项目业务阶段</h2>
      <span v-if="active >= 0">当前位置 · {{ phases[active].title }}</span>
      <span v-else>各区域按同一流程开展工作</span>
    </div>
    <ol class="phase-track">
      <li v-for="(step, index) in phases" :key="step.module" :class="{ 'phase-current': active === index }">
        <RouterLink :to="target(step)" :aria-current="active === index ? 'step' : 'false'">
          <span class="phase-number" aria-hidden="true">{{ index + 1 }}</span>
          <span class="phase-label"><strong>{{ step.title }}</strong><small>{{ captions[index] }}</small></span>
        </RouterLink>
        <UiIcon v-if="index < phases.length - 1" class="phase-arrow" name="chevron" :size="15" />
      </li>
    </ol>
    <nav v-if="active >= 2" class="phase-branches" aria-label="发布后并行业务">
      <span>发布后可并行办理</span>
      <RouterLink v-for="item in postRelease" :key="item.module" :to="target(item)" :class="{ 'branch-current': module === item.module }">{{ item.label }}</RouterLink>
    </nav>
  </section>
</template>
