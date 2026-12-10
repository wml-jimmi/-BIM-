<script setup lang="ts">
import { computed, ref } from 'vue';
import { catalogKinds, materialUsages, type CatalogKind, type CatalogRecord, type MaterialReference, type StandardReference } from './catalog';

const props = defineProps<{
  kind: CatalogKind;
  record?: CatalogRecord;
  materials: MaterialReference[];
  standards: StandardReference[];
  busy: boolean;
  error: string;
}>();
const emit = defineEmits<{ save: [record: Record<string, unknown>]; cancel: [] }>();
const item = computed(() => catalogKinds[props.kind].item);
const lockedUnit = computed(() => Boolean(props.record?._count?.batches));
const row = props.record;
const code = ref(row?.code ?? '');
const name = ref(row?.name ?? '');
const category = ref(row?.category ?? '');
const specification = ref(row?.specification ?? '');
const unit = ref(row?.unit ?? '');
const usage=ref(row?.usage ?? 'UNCLASSIFIED');
const revision = ref(row?.revision ?? '');
const notes = ref(row?.notes ?? '');
const materialIds = ref(row?.materials?.map(({ id }) => id) ?? []);
const standardIds = ref(row?.standards?.map(({ id }) => id) ?? []);
const materialSearch = ref('');
const selectedMaterials = computed(() => props.materials.filter(entry => materialIds.value.includes(entry.id)));
const matchingMaterials = computed(() => {
  const term = materialSearch.value.trim().toLocaleLowerCase();
  return props.materials.filter(entry => [entry.name, entry.code, entry.unit].join(' ').toLocaleLowerCase().includes(term));
});
function removeMaterial(id: string) {
  materialIds.value = materialIds.value.filter(value => value !== id);
}

function submit() {
  const base = { code: code.value, name: name.value };
  if (props.kind === 'materials') emit('save', { ...base, category: category.value, specification: specification.value, unit: unit.value, usage:usage.value });
  if (props.kind === 'standards') emit('save', { ...base, revision: revision.value, notes: notes.value });
  if (props.kind === 'components') emit('save', { ...base, category: category.value, notes: notes.value, materialIds: materialIds.value, standardIds: standardIds.value });
}
</script>

<template>
  <form class="record-form library-form" @submit.prevent="submit">
    <fieldset class="library-fields" :disabled="busy">
      <div class="form-fields">
        <label>{{ kind === 'standards' ? '规范编号' : item + '编码' }}
          <input v-model.trim="code" :readonly="Boolean(record)" required minlength="2" maxlength="40" />
        </label>
        <label>{{ item }}名称
          <input v-model.trim="name" required maxlength="80" />
        </label>
        <label v-if="kind !== 'standards'">分类
          <input v-model.trim="category" maxlength="40" />
        </label>
        <label v-if="kind === 'materials'">用途分类<select v-model="usage"><option v-for="(label,key) in materialUsages" :key="key" :value="key">{{ label }}</option></select></label>
        <label v-if="kind === 'materials'">计量单位
          <input v-model.trim="unit" :readonly="lockedUnit" required maxlength="80" placeholder="例如 块" />
          <small v-if="lockedUnit">此材料已有批次，计量单位已锁定。</small>
        </label>
        <label v-if="kind === 'standards'">规范版本
          <input v-model.trim="revision" :readonly="Boolean(record)" required maxlength="80" placeholder="例如 V1" />
        </label>
        <label class="wide">{{ kind === 'materials' ? '规格说明' : kind === 'standards' ? '适用说明' : '用途说明' }}
          <textarea v-if="kind === 'materials'" v-model.trim="specification" rows="2" maxlength="300" />
          <textarea v-else v-model.trim="notes" rows="2" maxlength="300" />
        </label>
      </div>
      <div v-if="kind === 'components'" class="reference-fields">
        <fieldset class="material-choices">
          <legend>关联材料 · 已选 {{ materialIds.length }} 项</legend>
          <div v-if="selectedMaterials.length" class="selected-materials" aria-label="已关联材料">
            <div v-for="entry in selectedMaterials" :key="entry.id" class="selected-material">
              <span>{{ entry.name }}</span>
              <button type="button" :aria-label="'移除材料 ' + entry.name + ' ' + entry.code" :title="'移除 ' + entry.code" @click="removeMaterial(entry.id)">×</button>
            </div>
          </div>
          <p v-if="!materials.length" class="muted">先在材料库新增材料。</p>
          <template v-else>
            <input type="search" v-model="materialSearch" aria-label="搜索可关联材料" placeholder="按材料名称或编码搜索" />
            <p v-if="!matchingMaterials.length" class="muted">找不到匹配材料。</p>
            <div v-else class="material-choice-list"><label v-for="entry in matchingMaterials" :key="entry.id">
              <input type="checkbox" v-model="materialIds" :value="entry.id" />
              <span>{{ entry.name }} <small>{{ entry.code }} · {{ entry.unit }}</small></span>
            </label></div>
          </template>
        </fieldset>
        <fieldset>
          <legend>关联规范版本</legend>
          <p v-if="!standards.length" class="muted">先在规范库新增规范版本。</p>
          <label v-for="entry in standards" :key="entry.id">
            <input type="checkbox" v-model="standardIds" :value="entry.id" />
            <span>{{ entry.name }} <small>{{ entry.code }} · {{ entry.revision }}</small></span>
          </label>
        </fieldset>
      </div>
      <p v-if="error" class="form-message" role="alert">{{ error }}</p>
      <div class="actions">
        <button type="submit" class="button primary">{{ busy ? '正在保存…' : '保存' }}</button>
        <button type="button" class="button" @click="emit('cancel')">取消</button>
      </div>
    </fieldset>
  </form>
</template>
