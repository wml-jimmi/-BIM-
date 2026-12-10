<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import ModuleHeader from './ModuleHeader.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import DocumentContext from './DocumentContext.vue';
import { permitted, showPage } from './session';
import { read, write } from './api';
import { designStatus, useDesignScope } from './design';
import DesignScopeBar from './DesignScopeBar.vue';
import { amountText, type CatalogMaterial, type TakeoffResult } from './bim-workbench';
import './design.css';

type Release = {
  id: string; serialNo?: string | null; code: string; title: string; version: number; status: 'PUBLISHED' | 'SUPERSEDED';
  hasTakeoff: boolean; hasDraft: boolean;
};
type Source = {
  modelId: string; modelCode: string; modelName: string; modelVersion: number; typeCode: string; typeName: string;
  quantityKey: string; total: number | null; count: number; details: TakeoffResult['rows'][number]['details'];
};
type QuantityLine = { key: string; material: CatalogMaterial; designQuantity: string | null; sources: Source[] };
type DraftLine = Pick<QuantityLine, 'key' | 'material'> & { designQuantity: string; requestedQuantity: string; reason: string | null };
type Draft = { id: string; serialNo?: string | null; revision: number; note: string | null; lines: DraftLine[]; updatedAt: string };
type Detail = {
  status: Release['status']; lines: QuantityLine[]; draft: Draft | null;
  coverage: { linked: number; confirmed: number; unmapped: number; excluded: number; issues: number };
};

const props = defineProps<{ pageKey: string }>();
const route = useRoute();
const { projects, areas, project, area, isScopeLoading, scopeError, changeProject, changeArea, loadScope } = useDesignScope();
const path = computed(() => project.value && area.value
  ? 'materials/' + encodeURIComponent(project.value) + '/areas/' + encodeURIComponent(area.value) + '/releases'
  : '');
const purchases = computed(() => props.pageKey === 'purchases');
const releases = ref<Release[]>([]);
const releaseId = ref('');
const selected = computed(() => releases.value.find(({ id }) => id === releaseId.value));
const detail = ref<Detail | null>(null);
const editable = computed(() => detail.value?.status === 'PUBLISHED' && ['procurement/plan','materials/purchases'].some(page => permitted('materials.write',project.value,area.value,page,true)));
const canOrder = computed(() => ['procurement/orders','materials/orders'].some(page => permitted('materials.write',project.value,area.value,page,true)));
const revision = ref(0);
const listLoading = ref(false);
const detailLoading = ref(false);
const listError = ref('');
const detailError = ref('');
const formError = ref('');
const saved = ref('');
const saving = ref(false);
const editing = ref(false);
const generating = ref(false);
const draftLines = ref<DraftLine[]>([]);
const note = ref('');
const eligible = computed(() => (detail.value?.lines ?? []).filter(({ designQuantity }) => Number(designQuantity) > 0));

watch([path, revision], async ([resource], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  releases.value = [];
  releaseId.value = '';
  listError.value = '';
  listLoading.value = Boolean(resource);
  if (!resource) return;
  try {
    const result = await read<Release[]>(resource, controller.signal);
    if (controller.signal.aborted) return;
    releases.value = result;
    const requested = route.query.project === project.value && route.query.area === area.value
      ? route.query.release : null;
    const remembered = sessionStorage.getItem('materials-release:' + resource);
    releaseId.value = (result.find(({ id }) => id === requested)
      ?? result.find(({ id }) => id === remembered)
      ?? result.find(({ status, hasDraft }) => purchases.value && status === 'PUBLISHED' && hasDraft)
      ?? result.find(({ status, hasTakeoff }) => status === 'PUBLISHED' && hasTakeoff)
      ?? result[0])?.id ?? '';
  } catch (error) {
    if (!controller.signal.aborted) listError.value = (error as Error).message;
  } finally {
    if (!controller.signal.aborted) listLoading.value = false;
  }
}, { immediate: true });

function setDraft(draft: Draft | null) {
  draftLines.value = draft?.lines.map((line) => ({ ...line })) ?? [];
  note.value = draft?.note ?? '';
}

watch([path, releaseId, revision], async ([resource, id], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  detail.value = null;
  editing.value = false;
  generating.value = false;
  setDraft(null);
  detailError.value = '';
  formError.value = '';
  saved.value = '';
  detailLoading.value = Boolean(resource && id);
  if (!resource || !id) return;
  sessionStorage.setItem('materials-release:' + resource, id);
  try {
    const result = await read<Detail>(resource + '/' + id, controller.signal);
    if (controller.signal.aborted) return;
    detail.value = result;
    setDraft(result.draft);
  } catch (error) {
    if (!controller.signal.aborted) detailError.value = (error as Error).message;
  } finally {
    if (!controller.signal.aborted) detailLoading.value = false;
  }
});

watch(() => route.query.release, (id) => {
  if (route.query.project === project.value && route.query.area === area.value && releases.value.some((entry) => entry.id === id)) {
    releaseId.value = id as string;
  }
});

function stopEditing() {
  editing.value = false;
  generating.value = false;
  formError.value = '';
  setDraft(detail.value?.draft ?? null);
}
function link(page: string) {
  const path = page==='purchases' ? '/modules/procurement/plan' : '/modules/materials/' + page;
  return { path, query: { project: project.value, area: area.value, release: releaseId.value } };
}

function startPlan() {
  draftLines.value = eligible.value.map(({key,material,designQuantity}) => ({
    key,material,designQuantity:designQuantity!,requestedQuantity:designQuantity!,reason:null,
  }));
  note.value = '';
  generating.value = true;
}

async function saveDraft() {
  const current = detail.value;
  if (!current || !editable.value || saving.value) return;
  const resource = path.value;
  const id = releaseId.value;
  const lines = draftLines.value;
  saving.value = true;
  formError.value = '';
  saved.value = '';
  try {
    const draft = await write<Draft>(resource + '/' + id + '/draft', 'POST', {
      revision: current.draft?.revision ?? 0,
      note: note.value,
      lines: lines.map(({ key, requestedQuantity, reason }) => ({ key, requestedQuantity, reason })),
    });
    if (detail.value !== current) return;
    detail.value = { ...current, draft };
    if (selected.value) selected.value.hasDraft = true;
    setDraft(draft);
    editing.value = false;
    generating.value = false;
    saved.value = current.draft ? '物料计划已保存。' : '物料计划已生成。';
  } catch (error) {
    if (detail.value === current) formError.value = (error as Error).message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <main class="main">
    <div class="content demand">
      <ModuleHeader :module="purchases?'procurement':'materials'" :title="purchases ? '物料计划' : '设计算量清单'" :description="purchases ? '按已确认的发布版算量编制物料计划，记录计划量与差异原因。' : '按发布成果核对材料用量，展开清单可查看来源模型和构件。'" :project="project" :area="area" :submit="editing" />
      <DesignScopeBar :projects="projects" :areas="areas" :project="project" :area="area" :busy="isScopeLoading || saving" @project="changeProject" @area="changeArea" />
      <div v-if="scopeError || listError || detailError" class="notice" role="alert">
        {{ scopeError || listError || detailError }}
        <button type="button" @click="scopeError ? loadScope() : revision++">重试</button>
      </div>
      <p v-else-if="isScopeLoading || listLoading" class="notice" role="status">正在读取发布成果…</p>
      <p v-else-if="!path" class="notice">请先选择已有区域的项目。</p>
      <div v-else-if="!releases.length" class="notice">
        当前区域暂无发布成果。
        <RouterLink class="button compact" :to="{ path: '/modules/workflow/release', query: { project, area } }">前往成果发布与归档</RouterLink>
      </div>
      <template v-else>
        <section class="panel">
          <div class="panel-heading"><h2>算量依据</h2><span v-if="detail" class="state" :class="{ published: editable }">{{ designStatus[detail.status] }}</span></div>
          <div class="demand-scope">
            <div v-if="selected" class="demand-scope-source"><strong>{{ selected.title }} · V{{ selected.version }} <small class="document-serial">{{ selected.serialNo }}</small></strong><small>{{ selected.code }}</small></div>
            <RouterLink v-if="selected" class="button compact" :to="{ path: '/modules/workflow/records', query: { project, area, record: 'release:' + selected.id } }">查看关联成果</RouterLink>
            <label>选择发布成果<select v-model="releaseId" :disabled="saving">
              <option v-for="release in releases" :key="release.id" :value="release.id">{{ release.title }} V{{ release.version }}{{ release.status==='SUPERSEDED'?' · 历史版本':'' }}</option>
            </select></label>
          </div>
        </section>
        <p v-if="detailLoading" class="notice" role="status">正在读取算量与采购需求…</p>
        <template v-else-if="detail">
          <p v-if="detail.status !== 'PUBLISHED'" class="notice">此成果已被新版替代。历史算量与采购需求保留供查阅。</p>
          <p v-if="saved" class="saved" role="status">{{ saved }}</p>
          <p v-if="formError" class="form-message" role="alert">{{ formError }}</p>
          <section v-if="!purchases" class="panel" aria-label="发布版材料用量">
            <div class="panel-heading"><h2>材料用量</h2><span class="muted">{{ detail.lines.length }} 项材料 · {{ detail.coverage.confirmed }}/{{ detail.coverage.linked }} 个模型含已确认算量</span></div>
            <div class="demand-body">
              <p v-if="!detail.lines.length" class="empty">此成果发布时没有已确认的 BIM 算量。请在 BIM 中核对并确认算量，再发布新的成果版本。</p>
              <p v-else-if="detail.coverage.confirmed < detail.coverage.linked || detail.coverage.unmapped || detail.coverage.excluded || detail.coverage.issues" class="notice">
                归档量只包含已成功计算的条目。{{ detail.coverage.unmapped }} 个构件未关联，{{ detail.coverage.excluded }} 个已关联构件未纳入算量规则，{{ detail.coverage.issues }} 条构件用量待核对。
              </p>
              <details v-for="line in detail.lines" :key="line.key" class="demand-line">
                <summary>
                  <span><strong>{{ line.material.name }}</strong><small>{{ line.material.code }}{{ line.material.specification ? ' · ' + line.material.specification : '' }} · {{ line.sources.length }} 组来源</small></span>
                  <strong>{{ line.designQuantity === null ? '待核对' : line.designQuantity + ' ' + line.material.unit }}</strong>
                </summary>
                <div v-for="source in line.sources" :key="source.modelId + ':' + source.typeCode" class="demand-source">
                  <h3>{{ source.modelName }} · 模型 V{{ source.modelVersion }}</h3>
                  <p class="muted">{{ source.modelCode }} · {{ source.typeName }} · {{ source.count }}/{{ source.details.length }} 条已计量 · {{ amountText(source.total) }} {{ line.material.unit }}</p>
                  <div class="demand-table-wrap" tabindex="0" aria-label="构件工程量">
                    <table>
                      <thead><tr><th>构件</th><th>工程量字段</th><th>原始量</th><th>计入量</th></tr></thead>
                      <tbody>
                        <tr v-for="part in source.details" :key="part.code">
                          <td>{{ part.name }}<small>{{ part.code }}</small><small v-if="part.ifcGlobalId">GlobalId {{ part.ifcGlobalId }}</small></td>
                          <td>{{ part.input ? part.input.group + ' · ' + part.input.name : '未读取' }}</td>
                          <td>{{ part.input ? amountText(part.input.value) + ' ' + (part.input.unit ?? '') : '—' }}</td>
                          <td>{{ part.amount === null ? (part.problem ?? '待核对') : amountText(part.amount) + ' ' + line.material.unit }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </details>
              <div v-if="detail.draft || (eligible.length && editable)" class="actions demand-actions">
                <RouterLink v-if="detail.draft" class="button primary" :to="link('purchases')">查看物料计划</RouterLink>
                <button v-else class="button primary" type="button" :disabled="saving" @click="startPlan">生成物料计划</button>
              </div>
              <p v-else-if="detail.lines.length && editable" class="empty">当前没有大于零的有效用量可生成采购需求。</p>
            </div>
          </section>
          <section v-else class="panel" aria-label="物料计划">
            <div class="panel-heading"><h2>物料计划</h2><span v-if="detail.draft" class="state published">计划已保存</span></div>
            <div v-if="!detail.draft" class="demand-body">
              <p v-if="!eligible.length" class="empty">所选成果暂无大于零的已确认算量。</p>
              <template v-else>
                <div class="table-scroll"><table>
                  <thead><tr><th>材料</th><th>规格</th><th>计量单位</th><th>确认设计量</th></tr></thead>
                  <tbody><tr v-for="line in eligible" :key="line.key"><td>{{ line.material.name }}<small>{{ line.material.code }}</small></td>
                    <td>{{ line.material.specification || '—' }}</td><td>{{ line.material.unit }}</td><td>{{ line.designQuantity }}</td></tr></tbody>
                </table></div>
                <div v-if="editable" class="actions demand-actions"><button class="button primary" type="button" @click="startPlan">编制物料计划</button></div>
              </template>
              <RouterLink v-if="showPage('materials','quantities',project,area)" class="button compact" :to="link('quantities')">查看设计算量清单</RouterLink>
            </div>
            <div v-else class="demand-body">
              <DocumentContext :project="project" :area="area" :serial="detail.draft.serialNo" />
              <p class="file-label">最近保存 {{ new Date(detail.draft.updatedAt).toLocaleString('zh-CN') }}</p>
              <div class="table-scroll"><table>
                <thead><tr><th scope="col">材料</th><th scope="col">规格</th><th scope="col">单位</th><th scope="col">设计量</th><th scope="col">计划量</th><th scope="col">差异原因</th></tr></thead>
                <tbody><tr v-for="line in detail.draft.lines" :key="line.key">
                  <td><strong>{{ line.material.name }}</strong><small>{{ line.material.code }}</small></td>
                  <td>{{ line.material.specification || '—' }}</td><td>{{ line.material.unit }}</td>
                  <td>{{ line.designQuantity }}</td><td>{{ line.requestedQuantity }}</td><td>{{ line.reason || '—' }}</td>
                </tr></tbody>
              </table></div>
              <p v-if="detail.draft.note" class="file-label">计划备注 · {{ detail.draft.note }}</p>
              <div class="actions demand-actions">
                <button v-if="editable" type="button" class="button" @click="editing = true">编辑物料计划</button>
                <RouterLink v-if="detail.status==='PUBLISHED' && canOrder" class="button primary" :to="{path:'/modules/procurement/orders',query:{project,area,mode:'submit',source:detail.draft.id}}">创建采购申请</RouterLink>
                <RouterLink class="button" :to="link('quantities')">查看来源算量</RouterLink>
              </div>
            </div>
          </section>
          <SubmissionDialog :open="Boolean(generating || purchases && editing && detail.draft)" :title="generating?'编制物料计划':'编辑物料计划'" :project="project" :area="area" :serial="detail.draft?.serialNo" :busy="saving" :error="formError" @close="stopEditing">
            <form class="demand-body" @submit.prevent="saveDraft">
              <p v-if="detail.draft" class="file-label">最近保存 {{ new Date(detail.draft.updatedAt).toLocaleString('zh-CN') }}</p>
              <div v-for="line in draftLines" :key="line.key" class="demand-draft-line">
                <div><strong>{{ line.material.name }}</strong><small>{{ line.material.code }}{{ line.material.specification ? ' · ' + line.material.specification : '' }}</small><span>设计量 {{ line.designQuantity }} {{ line.material.unit }}</span></div>
                <label>计划量（{{ line.material.unit }}）
                  <input v-model.trim="line.requestedQuantity" inputmode="decimal" type="text" maxlength="19" required :readonly="!editable || saving" />
                </label>
                <label>差异原因
                  <input v-model.trim="line.reason" type="text" maxlength="200" placeholder="计划量与设计量不同时填写" :readonly="!editable || saving" />
                </label>
              </div>
              <label class="demand-note">计划备注
                <textarea v-model.trim="note" rows="2" maxlength="500" :readonly="!editable || saving"></textarea>
              </label>
              <div class="actions demand-actions">
                <button v-if="editable" class="button primary" type="submit" :disabled="saving">{{ saving ? '正在保存…' : '保存物料计划' }}</button>
                <button class="button" type="button" :disabled="saving" @click="stopEditing">取消编辑</button>
              </div>
            </form>
          </SubmissionDialog>
        </template>
      </template>
    </div>
  </main>
</template>

<style scoped>
.demand-scope, .demand-body { padding: 12px 16px 16px; min-width: 0; }
.demand-scope { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; }
.demand-scope-source { flex: 1 0 min(260px, 100%); min-width: 0; overflow-wrap: anywhere; }
.demand label { display: grid; gap: 5px; font-size: 13px; color: var(--ink); }
.demand select, .demand input, .demand textarea {
  width: 100%; min-width: 0; border: 1px solid var(--line-strong); border-radius: 8px; padding: 8px;
  color: var(--text); background: var(--surface);
}
.demand-line { border: 1px solid var(--line); border-radius: 8px; margin-top: 8px; min-width: 0; }
.demand-line summary { cursor: pointer; padding: 11px 12px; }
.demand-line summary > span { display: inline-block; vertical-align: middle; margin: 0 12px 0 4px; }
.demand-line summary > strong { color: var(--blue); }
.demand small { display: block; color: var(--muted); overflow-wrap: anywhere; }
.demand-source { border-top: 1px solid var(--line); padding: 12px; }
.demand-source h3 { margin: 0 0 4px; }
.demand-table-wrap { overflow: auto; margin-top: 8px; }
.demand table { width: 100%; min-width: 530px; border-collapse: collapse; font-size: 13px; }
.demand td, .demand th { text-align: left; padding: 7px 9px; border-bottom: 1px solid var(--line); vertical-align: top; }
.demand th { background: var(--surface-soft); }
.demand-draft-line {
  display: grid; grid-template-columns: minmax(120px, 1fr) minmax(115px, 0.6fr) minmax(160px, 1.3fr);
  gap: 12px; align-items: end; padding: 12px; border-top: 1px solid var(--line);
}
.demand-draft-line span { display: block; margin-top: 3px; color: var(--blue); font-size: 13px; }
.demand-note { max-width: 620px; margin-top: 14px; }
.demand-actions { margin-top: 12px; }
@media (max-width: 680px) {
  .demand-draft-line { grid-template-columns: minmax(0, 1fr); }
  .demand .panel-heading { flex-wrap: wrap; gap: 4px 10px; }
}
</style>
