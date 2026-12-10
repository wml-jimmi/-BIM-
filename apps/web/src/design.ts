import { computed, inject, onMounted, onUnmounted, ref, watchEffect, type InjectionKey, type Ref } from 'vue';
import { read, type AreaSummary, type ProjectSummary } from './api';
import { useRoute, useRouter } from 'vue-router';

export const designStatus = {
  DRAFT: '草稿', DENIED:'已拒绝', IN_REVIEW: '审核中', REJECTED: '已退回', APPROVED: '待发布', PUBLISHED: '已发布', SUPERSEDED: '已被替代',
};
export type DesignStatus = keyof typeof designStatus;

export type PreviewComponent = {
  code: string; name: string; ifcGlobalId: string | null; ifcType: string | null; previewRow: number | null; previewColumn: number | null;
  componentType: { code: string; name: string } | null;
};
export type DesignModel = { id: string; serialNo?: string | null; modelCode: string; name: string; version: number; sourceName: string | null; rvtImport?: { id: string; sourceName: string; discipline: string; phase: string } | null; components: PreviewComponent[] };
export type DesignEvent = { id: string; action: 'SUBMITTED' | 'REJECTED' | 'APPROVED' | 'PUBLISHED' | 'DENIED'; note: string | null; createdAt: string };
export type DesignAttachment = { key: string; name: string; bytes: number; href?: string };
export type DesignPerson = { id: string; name: string; username: string; roleName?:string };
export type ReleaseRequest = {
  id: string; serialNo?: string | null; title: string; note?: string | null; status: string;
  attachments?: DesignAttachment[]; approval?: import('./approval').Approval;
  priorRelease?: Pick<DesignSubmission,'id'|'title'|'version'|'serialNo'|'models'> & Partial<Pick<DesignSubmission,'drawingName'|'bimCoverage'>> | null;
  createdAt?: string; updatedAt?: string;
};
export type DesignSubmission = {
  id: string; serialNo?: string | null; title: string; version: number; status: DesignStatus; drawingName: string | null;
  approval?: import('./approval').Approval;
  attachments?: DesignAttachment[];
  bimCoverage?: { confirmed: number; linked: number };
  submittedAt?: string; submittedByName?: string | null; updatedAt?: string;
  releaseRequests?: ReleaseRequest[];
  canRequestRelease?: boolean;
  models: { modelVersion: Pick<DesignModel, 'id' | 'modelCode' | 'name' | 'version'> }[];
  events: DesignEvent[];
};
export type DesignTask = {
  id: string; serialNo?: string | null; code: string; title: string; assignee: string | null; submissions: DesignSubmission[];
  scope?: string | null; requirements?: string | null; deliverableRequirements?: string | null; dueDate?: string | null;
  assigneeId?: string | null; assignedAt?: string | null; assignedByName?: string | null; createdByName?: string | null;
  attachments?: DesignAttachment[]; assignmentPending?: boolean; canSubmit?: boolean;
  baseReleaseId?: string | null; revisionIssues?: {id:string;serialNo?:string|null;title:string}[];
};
export function taskState(task: DesignTask) {
  const latest = task.submissions[0];
  return latest ? designStatus[latest.status] : task.assignee ? '待提交' : '待分派';
}

export type WorkspaceScope = { project: string; projectName: string; area?: string; areaName?: string };
export const workspaceScopeKey: InjectionKey<Ref<WorkspaceScope | undefined>> = Symbol('workspaceScope');

export function reflectWorkspaceScope(readScope: () => WorkspaceScope | undefined) {
  const context = inject(workspaceScopeKey, undefined);
  if (context) watchEffect(() => {
    const selected = readScope();
    if (selected) context.value = selected;
  });
}

export function useDesignScope(enabled = true, canViewArea?: (project: string, area: AreaSummary) => boolean) {
  const route = useRoute();
  const router = useRouter();
  const projects = ref<ProjectSummary[]>([]);
  const areas = ref<AreaSummary[]>([]);
  const project = ref('');
  const area = ref('');
  const isScopeLoading = ref(true);
  const scopeError = ref('');
  let request: AbortController | undefined;
  const suffix = computed(() => project.value && area.value
    ? encodeURIComponent(project.value) + '/areas/' + encodeURIComponent(area.value) : '');
  const modelsPath = computed(() => suffix.value ? 'bim/' + suffix.value + '/models' : '');
  const designPath = computed(() => suffix.value ? 'design/' + suffix.value : '');

  function updateScopeQuery() {
    const query = { ...route.query };
    for (const id of ['record', 'release', 'request', 'task', 'model', 'part', 'job', 'issue', 'rhino', 'rhinoBack', 'rhinoArea']) delete query[id];
    void router.replace({ query: { ...query, project: project.value, area: area.value || undefined } });
  }

  function changeArea(code: string, sync = true) {
    area.value = code;
    if (code) sessionStorage.setItem('design-area:' + project.value, code);
    if (sync) updateScopeQuery();
  }

  async function changeProject(code: string, sync = true, requestedArea?: string) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    project.value = code;
    area.value = '';
    areas.value = [];
    scopeError.value = '';
    isScopeLoading.value = true;
    try {
      if (code) {
        const entries = await read<AreaSummary[]>('projects/' + encodeURIComponent(code) + '/areas', controller.signal);
        if (controller.signal.aborted) return;
        const selected = canViewArea ? entries.filter(entry => canViewArea(code, entry)) : entries;
        areas.value = selected;
        sessionStorage.setItem('design-project', code);
        const requested = !sync && route.query.project === code && typeof route.query.area === 'string' ? route.query.area : null;
        const previous = requestedArea ?? requested ?? sessionStorage.getItem('design-area:' + code);
        changeArea(
          selected.find((entry) => entry.code === previous)?.code
          ?? selected.find((entry) => entry.code === 'SOUTH-A01')?.code
          ?? selected[0]?.code ?? '',
          false,
        );
      }
      if (sync) updateScopeQuery();
    } catch (error) {
      if (!controller.signal.aborted) scopeError.value = (error as Error).message;
    } finally {
      if (!controller.signal.aborted) isScopeLoading.value = false;
    }
  }

  async function loadScope() {
    scopeError.value = '';
    isScopeLoading.value = true;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    try {
      const items = await read<ProjectSummary[]>('projects', controller.signal);
      if (controller.signal.aborted) return;
      projects.value = items;
      const previous = typeof route.query.project === 'string' ? route.query.project : sessionStorage.getItem('design-project');
      const desired = projects.value.find((item) => item.code === previous)
        ?? projects.value.find((item) => item.code === 'CW-DEMO-01') ?? projects.value[0];
      await changeProject(desired?.code ?? '', false);
    } catch (error) {
      if (!controller.signal.aborted) {
        scopeError.value = (error as Error).message;
        isScopeLoading.value = false;
      }
    }
  }

  if (enabled) {
    reflectWorkspaceScope(() => {
      if (isScopeLoading.value || scopeError.value) return;
      const selected = projects.value.find((item) => item.code === project.value);
      const location = areas.value.find((item) => item.code === area.value);
      if (selected) return { project: selected.code, projectName: selected.name, area: location?.code, areaName: location?.name };
    });
    onMounted(loadScope);
  }
  onUnmounted(() => request?.abort());
  return { projects, areas, project, area, isScopeLoading, scopeError, modelsPath, designPath, changeArea, changeProject, loadScope };
}

