import { ServiceUnavailableException } from '@nestjs/common';
import { open } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { ifcTooLarge, maxConvertedIfcBytes, maxRvtBytes, mib, RvtStageError } from './rvt-limits';

const api = 'https://developer.api.autodesk.com';
const partBytes = 16 * mib;
const maxPartAttempts = 3;

function config() {
  const { APS_CLIENT_ID: id, APS_CLIENT_SECRET: secret, APS_RVT_BUCKET: bucket, APS_RVT_ENABLED: enabled } = process.env;
  return enabled === 'true' && id && secret && bucket && /^[a-z0-9._-]{3,128}$/.test(bucket) ? { id, secret, bucket } : null;
}

export function apsReady() { return Boolean(config()); }

async function remote<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(api + path, {
    ...init, headers: { Authorization: 'Bearer ' + token, ...init.headers },
    redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(40000), ...(init.signal ? [init.signal] : [])]),
  });
  if (!response.ok) throw new Error('Autodesk 返回 HTTP ' + response.status + '。');
  return response.json() as Promise<T>;
}

async function session(signal?: AbortSignal) {
  const settings = config();
  if (!settings) throw new ServiceUnavailableException('当前服务未配置 Autodesk 转换。');
  const response = await fetch(api + '/authentication/v2/token', {
    method: 'POST', headers: {
      Authorization: 'Basic ' + Buffer.from(settings.id + ':' + settings.secret).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'data:read data:write data:create' }),
    redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]),
  });
  if (!response.ok) throw new Error('Autodesk 授权失败。请检查服务端配置。');
  const payload = await response.json() as { access_token?: string };
  if (!payload.access_token) throw new Error('Autodesk 未返回访问令牌。');
  return { bucket: settings.bucket, token: payload.access_token };
}

function signedUrl(raw: string, service: 's3' | 'cdn') {
  const url = new URL(raw);
  const allowed = service === 's3' ? /(^|\.)amazonaws\.com$/i : /(^|\.)autodesk\.com$/i;
  if (url.protocol !== 'https:' || url.username || url.password || !allowed.test(url.hostname)) {
    throw new Error('Autodesk 返回了无法验证的文件地址。');
  }
  return url;
}

async function uploadOriginal(jobId: string, sourcePath: string, expectedBytes: number, settings: Awaited<ReturnType<typeof session>>, signal: AbortSignal) {
  const { bucket, token } = settings;
  const objectPath = '/oss/v2/buckets/' + encodeURIComponent(bucket) + '/objects/' + encodeURIComponent(jobId) + '.rvt/signeds3upload';
  const source = await open(sourcePath, 'r');
  try {
    const file = await source.stat();
    if (!file.isFile() || file.size !== expectedBytes || file.size < 1 || file.size > maxRvtBytes) {
      throw new RvtStageError('APS_UPLOAD', '本机原件大小与收件记录不一致，或超出 300 MiB。');
    }
    const count = Math.ceil(file.size / partBytes);
    const sign = async (firstPart: number, parts: number, key?: string) => {
      const query = new URLSearchParams({ firstPart: String(firstPart), parts: String(parts), minutesExpiration: '15', useAcceleration: 'false' });
      if (key) query.set('uploadKey', key);
      const signed = await remote<{ urls: string[]; uploadKey: string }>(objectPath + '?' + query, token, { signal });
      if (signed.urls?.length !== parts || !signed.uploadKey || (key && signed.uploadKey !== key)) {
        throw new RvtStageError('APS_UPLOAD', 'Autodesk 返回的分片上传会话不完整。');
      }
      return signed;
    };
    const { urls, uploadKey } = await sign(1, count);
    for (let index = 0; index < count; index++) {
      signal.throwIfAborted();
      const start = index * partBytes;
      const bytes = new Uint8Array(Math.min(partBytes, file.size - start));
      for (let offset = 0; offset < bytes.length;) {
        const result = await source.read(bytes, offset, bytes.length - offset, start + offset);
        if (!result.bytesRead) throw new RvtStageError('APS_UPLOAD', '本机原件读取中断。');
        offset += result.bytesRead;
      }
      let url = urls[index];
      for (let attempt = 1; ; attempt++) {
        signal.throwIfAborted();
        let networkCode: string | undefined;
        const sent = await fetch(signedUrl(url, 's3'), {
          method: 'PUT', body: bytes, headers: { 'Content-Length': String(bytes.length) },
          redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
        }).catch((error: unknown) => {
          const cause = error instanceof Error ? error.cause as NodeJS.ErrnoException | undefined : undefined;
          networkCode = typeof cause?.code === 'string' && /^[A-Z0-9_]+$/.test(cause.code) ? cause.code
            : error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : undefined;
          return null;
        });
        await sent?.body?.cancel().catch(() => undefined);
        if (sent?.ok) break;
        const status = sent?.status;
        const canRetry = !status || status === 403 || status === 408 || status === 429 || status >= 500;
        if (!canRetry || attempt >= maxPartAttempts || signal.aborted) {
          throw new RvtStageError('APS_UPLOAD', '第 ' + (index + 1) + ' / ' + count + ' 个分片上传失败（'
            + (status ? 'HTTP ' + status : '连接中断或超时' + (networkCode ? ' · ' + networkCode : '')) + '，已尝试 ' + attempt + ' 次）。');
        }
        await delay(500 * 2 ** (attempt - 1), undefined, { signal });
        if (status === 403) [url] = (await sign(index + 1, 1, uploadKey)).urls;
      }
    }
    const uploaded = await remote<{ objectId: string }>(objectPath, token, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uploadKey }), signal,
    });
    if (!uploaded.objectId) throw new RvtStageError('APS_UPLOAD', 'Autodesk 未确认合并后的模型对象。');
    return Buffer.from(uploaded.objectId).toString('base64url');
  } finally {
    await source.close();
  }
}

export async function submitRvt(jobId: string, sourcePath: string, expectedBytes: number) {
  // Keep upload, including retries, within the queue's 15-minute lease.
  const signal = AbortSignal.timeout(12 * 60 * 1000);
  let settings: Awaited<ReturnType<typeof session>>;
  let urn: string;
  try {
    settings = await session(signal);
    urn = await uploadOriginal(jobId, sourcePath, expectedBytes, settings, signal);
  } catch (error) {
    if (error instanceof RvtStageError) throw error;
    throw new RvtStageError('APS_UPLOAD', '原件上传未完成，请检查本机原件、Autodesk 服务配置或连接后重试。');
  }
  try {
    await remote('/modelderivative/v2/designdata/job', settings.token, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ads-force': 'true' },
      body: JSON.stringify({ input: { urn }, output: { formats: [{ type: 'ifc' }] } }),
    });
  } catch {
    throw new RvtStageError('CLOUD_CONVERSION', '原件已上传，Autodesk 未确认建立 IFC 转换任务。');
  }
  return urn;
}

type Derivative = { urn?: string; status?: string; outputType?: string; children?: Derivative[] };

function ifcAsset(node: Derivative, scope = false): string | undefined {
  const isIfc = scope || node.outputType === 'ifc';
  if (isIfc && typeof node.urn === 'string' && /\.ifc$/i.test(node.urn)) return node.urn;
  for (const child of node.children ?? []) {
    const urn = ifcAsset(child, isIfc);
    if (urn) return urn;
  }
}

export async function getConvertedRvt(urn: string): Promise<Buffer | null> {
  const { token } = await session();
  const path = '/modelderivative/v2/designdata/' + encodeURIComponent(urn) + '/manifest';
  const manifest = await remote<{ status?: string; derivatives?: Derivative[] }>(path, token);
  if (manifest.status === 'failed' || manifest.status === 'timeout') {
    throw new RvtStageError('CLOUD_CONVERSION', 'Autodesk 未能转换该 RVT。请检查源文件，或补交对应 IFC。');
  }
  if (manifest.status !== 'success') return null;
  const asset = (manifest.derivatives ?? []).map((node) => ifcAsset(node)).find(Boolean);
  if (!asset) throw new RvtStageError('CLOUD_CONVERSION', '转换任务未生成可用的 IFC。');
  const signed = await fetch(api + path + '/' + encodeURIComponent(asset) + '/signedcookies', {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  if (!signed.ok) throw new Error('Autodesk 未能返回 IFC 下载地址。');
  const { url, size: reportedSize } = await signed.json() as { url: string; size?: number };
  if (typeof reportedSize === 'number' && Number.isSafeInteger(reportedSize) && reportedSize > maxConvertedIfcBytes) {
    throw ifcTooLarge(reportedSize, true);
  }
  const cookies = signed.headers.getSetCookie().map((item) => item.split(';', 1)[0]).join('; ');
  const file = await fetch(signedUrl(url, 'cdn'), {
    headers: { 'Accept-Encoding': 'identity', ...(cookies ? { Cookie: cookies } : {}) }, redirect: 'error', signal: AbortSignal.timeout(120000),
  });
  if (!file.ok || !file.body) throw new Error('Autodesk 转换结果下载失败。');
  const encoding = file.headers.get('content-encoding');
  const advertised = !encoding || encoding === 'identity' ? Number(file.headers.get('content-length')) : 0;
  if (Number.isSafeInteger(advertised) && advertised > maxConvertedIfcBytes) {
    await file.body.cancel().catch(() => undefined);
    throw ifcTooLarge(advertised, true);
  }
  const reader = file.body.getReader();
  const sizedBuffer = Number.isSafeInteger(advertised) && advertised > 0 ? Buffer.allocUnsafe(advertised) : undefined;
  const buffers: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxConvertedIfcBytes) throw ifcTooLarge(size, false);
      if (sizedBuffer) {
        if (size > sizedBuffer.length) throw new Error('IFC 下载大小与响应声明不一致。');
        sizedBuffer.set(value, size - value.byteLength);
      } else buffers.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (sizedBuffer && size !== sizedBuffer.length) throw new Error('IFC 下载未收到完整文件。');
  return sizedBuffer ?? Buffer.concat(buffers, size);
}

