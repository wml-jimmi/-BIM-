export type AreaSummary = { code: string; name: string; building: string | null; facade: string | null };
export type ProjectSummary = { code: string; name: string; deletedAt?: string | null; _count: { areas: number; batches: number } };
type Component = { code: string; name: string };
type Model = { modelCode: string; name: string; version: number; components: Component[] };
type Deliverable = { code: string; title: string; version: number; status: import('./design').DesignStatus; models: { modelVersion: Model }[] };
type MaterialBatch = { code: string; received: string; material: { code: string; name: string; unit: string } };
export type Project = {
  code: string;
  name: string;
  areas: { code: string; name: string; building?: string | null; facade?: string | null; _count?: { models: number; tasks: number; rvtImports: number }; deliverables: Deliverable[] }[];
  batches: MaterialBatch[];
  overview: {
    issues: { OPEN: number; IN_PROGRESS: number; VERIFYING: number; RESOLVED: number } | null;
    progress: { percent: number; updatedAt: string; deliverable: { title: string; version: number; area: { code: string; name: string } } } | null;
    batches: { id: string; batchCode: string | null; materialName: string; unit: string; qty: string; area: { code: string; name: string } }[];
    canSeeStock: boolean;
    alerts?: {kind:'issue'|'rvt';id:string;title:string;serialNo?:string|null;area:string;release?:string}[];
  };
};
export type Integration = { kind: string; title: string; mode: 'mock' | 'external' };
export type IntegrationPreview = { kind: string; mode: 'mock' | 'external'; sample: unknown };

export async function read<T>(resource: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/v1/' + resource, { signal });
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('curtain-session-expired'));
    if (response.status === 403) throw new Error('当前账号没有该模块或区域的查看权限。');
    throw new Error(response.status === 404 ? '当前项目没有这项演示数据。' : '暂时无法读取平台数据，请检查本地服务。');
  }
  return response.json() as Promise<T>;
}

export type RecordInput = { code: string; name: string; building?: string | null; facade?: string | null };

export function write<T>(resource: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body: object): Promise<T> {
  return mutate(resource, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export function upload<T>(resource: string, body: FormData): Promise<T> {
  return mutate(resource, { method: 'POST', body });
}

export type SiteEvidence = {key:string;name:string;bytes:number;capture?:{source:'mock';channel:string;capturedAt:string;releaseId:string;model?:string;part?:string}};
export function siteWrite<T>(resource:string,method:'POST'|'PATCH',data:object,files:File[]) {
  if (!files.length) return write<T>(resource,method,data);
  const body=new FormData();
  body.set('payload',JSON.stringify(data));
  for (const file of files) body.append('attachments',file);
  return mutate<T>(resource,{method,body});
}

async function mutate<T>(resource: string, init: RequestInit): Promise<T> {
  const response = await fetch('/api/v1/' + resource, init);
  if (!response.ok) {
    if (response.status === 401 && !response.url.endsWith('/access/login')) window.dispatchEvent(new Event('curtain-session-expired'));
    const problem = await response.json().catch(() => null) as { message?: unknown } | null;
    const reason = problem?.message;
    throw new Error(response.status < 500 && typeof reason === 'string'
      ? reason
      : response.status === 413 ? '请求超过服务器或网关允许的大小。' : '暂时无法保存，请检查连接后重试。');
  }
  const result = await response.json() as T;
  if (/^(design|site|site-activity|construction-tasks|stock)\//.test(resource)) window.dispatchEvent(new Event('curtain-work-changed'));
  return result;
}


