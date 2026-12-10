<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import type { RecordInput } from './api';

const props = defineProps<{
  label: string;
  name?: string;
  code?: string;
  editing?: boolean;
  building?: string | null;
  facade?: string | null;
  busy: boolean;
  error: string;
}>();
const emit = defineEmits<{ save: [record: RecordInput]; cancel: [] }>();
const code = ref(props.code ?? '');
const name = ref(props.name ?? '');
const building = ref(props.building ?? '');
const facade = ref(props.facade ?? '');
const codeInput = ref<HTMLInputElement>();
const nameInput = ref<HTMLInputElement>();
onMounted(async () => {
  await nextTick();
  (props.editing ? nameInput.value : codeInput.value)?.focus();
});
</script>

<template>
  <form class="record-form" @submit.prevent="emit('save', label === '区域' ? { code, name, building, facade } : { code, name })">
    <div class="form-fields">
      <label>{{ label }}编码
        <input ref="codeInput" v-model.trim="code" :readonly="editing" :disabled="busy" required minlength="2" maxlength="40" :pattern="editing ? undefined : '[A-Za-z0-9][A-Za-z0-9_\\-]{1,39}'" :placeholder="label === '区域' ? '例如 EAST-A01' : '例如 CW-001'" />
      </label>
      <label>{{ label }}名称
        <input ref="nameInput" v-model.trim="name" :disabled="busy" required maxlength="80" :placeholder="label === '区域' ? '例如 东立面 A-01' : '例如 幕墙试点项目'" />
      </label>
      <label v-if="label === '区域'">楼栋（选填）<input v-model.trim="building" maxlength="80" :disabled="busy"></label>
      <label v-if="label === '区域'">立面（选填）<input v-model.trim="facade" maxlength="80" :disabled="busy"></label>
    </div>
    <p v-if="error" class="form-message" role="alert">{{ error }}</p>
    <div class="actions">
      <button type="submit" class="button primary" :disabled="busy">{{ busy ? '正在保存…' : '保存' }}</button>
      <button type="button" class="button" :disabled="busy" @click="emit('cancel')">取消</button>
    </div>
  </form>
</template>
