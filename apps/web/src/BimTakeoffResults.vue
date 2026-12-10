<script setup lang="ts">
import { amountText, type TakeoffResult } from './bim-workbench';

const props = defineProps<{ result: TakeoffResult }>();
function saveDetails() {
  const file = new Blob([JSON.stringify(props.result, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'BIM-算量明细.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>

<template>
  <div class="takeoff-result">
    <div class="result-summary">
      <strong>{{ result.confirmedAt ? '已确认试算' : '试算结果' }}</strong>
      <span>未关联 {{ result.unmapped }} 个 · 当前规则未覆盖 {{ result.excludedMapped }} 个已关联构件 · 明细异常 {{ result.issues }} 条</span>
      <button class="button compact" type="button" @click="saveDetails">下载完整明细</button>
    </div>
    <details v-for="row in result.rows" :key="row.type.code + '/' + row.material.code" class="takeoff-row">
      <summary>{{ row.type.name }} · {{ row.material.name }}（{{ row.material.code }}）<strong>{{ amountText(row.total) }} {{ row.total === null ? '' : row.material.unit }}</strong></summary>
      <p v-if="row.material.specification" class="file-label">材料规格 {{ row.material.specification }}</p>
      <p v-if="row.standards.length" class="file-label">关联规范 {{ row.standards.map(({ code, revision }) => code + ' ' + revision).join('、') }}</p>
      <div class="table-scroll">
        <table>
          <thead><tr><th>构件</th><th>来源</th><th>原始值</th><th>换算后</th><th>核对状态</th></tr></thead>
          <tbody><tr v-for="item in row.details.slice(0, 40)" :key="item.code">
            <td>{{ item.name }}<br><small>{{ item.code }}</small></td>
            <td>{{ item.input ? item.input.group + ' / ' + item.input.name : 'IFC' }}</td>
            <td>{{ item.input ? amountText(item.input.value) + ' ' + (item.input.unit ?? '单位缺失') : '缺失' }}</td>
            <td>{{ amountText(item.amount) }} {{ item.amount === null ? '' : row.material.unit }}</td>
            <td>{{ item.problem ?? '可计量' }}</td>
          </tr></tbody>
        </table>
      </div>
      <p v-if="row.details.length > 40" class="file-label">其余明细可在下载文件中查看。</p>
    </details>
  </div>
</template>

<style scoped>
.takeoff-result { display: grid; gap: 8px; min-width: 0; }
.result-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; color: var(--muted); font-size: 13px; }
.takeoff-row { border: 1px solid var(--line); border-radius: 8px; background: #fff; overflow: hidden; }
.takeoff-row summary { padding: 11px 12px; cursor: pointer; }
.takeoff-row summary strong { margin-left: 12px; color: var(--blue); }
.takeoff-row p { margin: 8px 12px; }
.takeoff-row small { color: var(--muted); }
</style>

