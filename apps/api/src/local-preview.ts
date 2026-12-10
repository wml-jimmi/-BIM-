import { timingSafeEqual } from 'node:crypto';
export type LocalRequest = { headers: Record<string,string|undefined>; socket?: { remoteAddress?: string } };
export function localPreview(req: LocalRequest) {
  const key = process.env.CURTAIN_LOCAL_PREVIEW_KEY ?? '';
  const supplied = req.headers['x-curtain-local-preview'];
  return process.env.NODE_ENV !== 'production' && process.env.SESSION_SECURE !== '1'
    && /^[0-9a-f]{64}$/.test(key) && typeof supplied === 'string' && /^[0-9a-f]{64}$/.test(supplied)
    && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress ?? '')
    && timingSafeEqual(Buffer.from(key,'hex'), Buffer.from(supplied,'hex'));
}
