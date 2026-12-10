<script setup lang="ts">
import { account } from './session';
defineProps<{ project?: string; area?: string; serial?: string | null; draft?: boolean }>();
</script>
<template>
  <dl class="document-context" aria-label="单据基本信息">
    <div><dt>项目</dt><dd>{{ project || '—' }}</dd></div>
    <div><dt>区域</dt><dd>{{ area || '—' }}</dd></div>
    <div><dt>流水号</dt><dd class="document-serial">{{ serial || (draft ? '保存后自动生成' : '—') }}</dd></div>
    <div v-if="draft"><dt>经办账号</dt><dd>{{ account?.name ?? '—' }}</dd></div>
  </dl>
</template>
