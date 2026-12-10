<script setup lang="ts">
import { ref, watch } from 'vue';
import { read, write } from './api';
import type { TakeoffOptions, TakeoffResult, TakeoffRule } from './bim-workbench';
import BimTakeoffResults from './BimTakeoffResults.vue';

const props = defineProps<{ resource: string; revision: number; writable?: boolean }>();
const empty = (): TakeoffRule => ({ typeCode: '', materialCode: '', quantityKey: '' });
const options = ref<TakeoffOptions>();
const rules = ref<TakeoffRule[]>([empty()]);
const result = ref<TakeoffResult>();
const pending = ref(false);
const busy = ref(false);
const error = ref('');
const saved = ref('');

watch([() => props.resource, () => props.revision], async ([resource], _, cleanup) => {
  const request = new AbortController();
  cleanup(() => request.abort());
  pending.value = true;
  result.value = undefined;
  error.value = '';
  saved.value = '';
  try {
    const data = await read<TakeoffOptions>(resource + '/takeoff', request.signal);
    if (request.signal.aborted) return;
    options.value = data;
    result.value = data.confirmed ?? undefined;
    rules.value = data.confirmed?.rows.map(({ rule }) => ({ ...rule })) ?? [empty()];
  } catch (cause) {
    if (!request.signal.aborted) error.value = (cause as Error).message;
  } finally {
    if (!request.signal.aborted) pending.value = false;
  }
}, { immediate: true });

function resetType(rule: TakeoffRule) {
  rule.materialCode = '';
  rule.quantityKey = '';
  resetResult();
}
function resetResult() {
  result.value = undefined;
  saved.value = '';
}

async function calculate(confirm = false) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  saved.value = '';
  try {
    result.value = await write<TakeoffResult>(props.resource + '/takeoff', 'POST', {
      rules: rules.value,
      confirm: confirm ? result.value?.fingerprint : undefined,
    });
    if (confirm) saved.value = '试算已确认。发布成果时会保留这份依据。';
  } catch (cause) {
    error.value = (cause as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="takeoff-panel" aria-label="设计算量试算">
    <header><h3>设计算量试算</h3><p>按已关联的构件类型选择材料和工程量来源。确认前可逐项核对。</p></header>
    <p v-if="pending" role="status">正在读取试算选项…</p>
    <p v-else-if="!options?.types.length">先将构件绑定到包含材料的构件类型。</p>
    <form v-else-if="writable" @submit.prevent="calculate()">
      <fieldset class="design-fieldset" :disabled="busy">
        <div v-for="(rule, i) in rules" :key="i" class="takeoff-rule">
          <label :for="'takeoff-type-' + i">构件类型</label>
          <select :id="'takeoff-type-' + i" v-model="rule.typeCode" required @change="resetType(rule)">
            <option disabled value="">选择已关联类型</option>
            <option v-for="entry in options.types" :key="entry.type.code" :value="entry.type.code" :disabled="!entry.type.materials.length">{{ entry.type.name }}（{{ entry.parts }} 个构件）</option>
          </select>
          <label :for="'takeoff-material-' + i">试算材料</label>
          <select :id="'takeoff-material-' + i" v-model="rule.materialCode" required @change="resetResult">
            <option disabled value="">选择材料</option>
            <option v-for="item in options.types.find(({ type }) => type.code === rule.typeCode)?.type.materials ?? []" :key="item.code" :value="item.code">{{ item.name }} · {{ item.unit }}</option>
          </select>
          <label :for="'takeoff-quantity-' + i">工程量来源</label>
          <select :id="'takeoff-quantity-' + i" v-model="rule.quantityKey" required @change="resetResult">
            <option disabled value="">选择工程量</option>
            <option value="count">每个构件计 1 件</option>
            <option v-for="item in options.types.find(({ type }) => type.code === rule.typeCode)?.quantities ?? []" :key="item.key" :value="item.key">{{ item.name }} · {{ item.group }}（{{ item.count }} 个有值）</option>
          </select>
          <button v-if="rules.length > 1" class="button compact" type="button" @click="rules.splice(i, 1); resetResult()">移除</button>
        </div>
        <div class="actions">
          <button class="button compact" type="button" :disabled="rules.length >= 30" @click="rules.push(empty()); resetResult()">添加规则</button>
          <button class="button primary" type="submit">运行试算</button>
          <button v-if="result && !result.confirmedAt" class="button compact" type="button" :disabled="!!result.issues" @click="calculate(true)">确认试算</button>
        </div>
      </fieldset>
    </form>
    <p v-if="error" class="form-message" role="alert">{{ error }}</p>
    <p v-if="saved" class="saved" role="status">{{ saved }}</p>
    <BimTakeoffResults v-if="result" :result="result" />
  </section>
</template>

<style scoped>
.takeoff-panel { display: grid; gap: 12px; padding: 16px; background: #fbf7ee; border: 1px solid var(--cream-line); border-radius: 8px; min-width: 0; }
.takeoff-panel h3, .takeoff-panel p { margin: 0; }
.takeoff-panel header p { margin-top: 4px; color: var(--muted); font-size: 13px; }
.takeoff-rule { display: grid; grid-template-columns: max-content minmax(100px, 1fr) max-content minmax(100px, 1fr) max-content minmax(140px, 1.3fr) auto; gap: 6px 9px; align-items: center; margin-bottom: 10px; font-size: 13px; }
.takeoff-rule select { width: 100%; min-width: 0; border: 1px solid var(--line-strong); padding: 7px; border-radius: 6px; font: inherit; background: #fff; color: var(--ink); }
@media (max-width: 930px) { .takeoff-rule { grid-template-columns: max-content minmax(90px, 1fr); } }
</style>

