<script setup lang="ts">
import { platformVersion,generations } from './platform-version';
import UiIcon from './UiIcon.vue';
</script>
<template>
  <main class="main"><div class="content platform-versions">
    <section class="panel version-heading"><div class="version-title-icon"><UiIcon name="workflow" :size="24" /></div>
      <div><h1>平台版本记录</h1><p>当前 {{platformVersion}} · 2026-12-07 · 第 {{generations.length}} 代</p></div>
      <RouterLink class="button compact" :to="{path:'/modules/construction/portfolio'}">公司项目总览</RouterLink>
    </section>
    <p class="muted">历史版本按项目文档、数据库迁移和本地备份回溯。第 1 至第 6 代是里程碑，{{platformVersion}} 起在平台正式显示版本号。</p>
    <ol class="version-entries">
      <li v-for="row in generations" :key="row.version" class="panel version-entry">
        <header><h2>{{row.title}}</h2><span class="state">{{row.version}}</span><small>{{row.date}}</small></header>
        <ul><li v-for="item in row.items" :key="item">{{item}}</li></ul>
      </li>
    </ol>
  </div></main>
</template>
<style scoped>
.version-heading { display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:16px; }
.version-heading .button { margin-inline-start:auto; }
.version-heading p { margin:4px 0 0;color:var(--muted); }
.version-title-icon { display:grid;place-items:center;width:43px;height:43px;border-radius:10px;background:var(--blue-soft);color:var(--blue); }
.version-entries { list-style:none;margin:16px 0;padding:0; }
.version-entry { padding:12px 15px; }
.version-entry header { display:flex;align-items:center;flex-wrap:wrap;gap:8px; }
.version-entry ul { margin:8px 0 2px;padding-inline-start:21px; }
</style>
