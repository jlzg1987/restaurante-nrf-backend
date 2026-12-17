import { createHash, timingSafeEqual } from 'node:crypto';

export const PROTOCOL_VERSION = '1';
export function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(key);
}
export function authorized(expected: unknown, provided: unknown): boolean {
  if (!validKey(expected) || !validKey(provided)) return false;
  return timingSafeEqual(createHash('sha256').update(expected).digest(), createHash('sha256').update(provided).digest());
}
export function serviceOrigin(raw: unknown): URL {
  if (typeof raw !== 'string' || !raw) throw new Error('CONNECTOR_NOT_CONFIGURED');
  const url = new URL(raw);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('INVALID_SERVICE_ORIGIN');
  }
  return url;
}
export type PeerHealth = { ok: true; service: string; integration: 'RESTAURANTE_NRF'; protocol: '1'; database: 'online' };
export async function probePeer(base: unknown, key: unknown, path: string, service: string): Promise<PeerHealth> {
  if (!validKey(key)) throw new Error('CONNECTOR_NOT_CONFIGURED');
  const origin = serviceOrigin(base);
  const response = await fetch(new URL(path, origin), {
    method: 'GET',
    headers: { Accept: 'application/json', 'X-Dante-Service-Key': key },
    redirect: 'error',
    signal: AbortSignal.timeout(4000)
  });
  if (!response.ok) { await response.body?.cancel(); throw new Error('PEER_HTTP_' + response.status); }
  if (!response.headers.get('content-type')?.includes('application/json')) { await response.body?.cancel(); throw new Error('INVALID_PEER_RESPONSE'); }
  // The contract is deliberately small; reject oversized/unexpected responses.
  const reader = response.body?.getReader();
  if (!reader) throw new Error('INVALID_PEER_RESPONSE');
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) { await reader.cancel(); throw new Error('INVALID_PEER_RESPONSE'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!data || data.ok !== true || data.service !== service || data.integration !== 'RESTAURANTE_NRF' ||
      data.protocol !== PROTOCOL_VERSION || data.database !== 'online') throw new Error('INVALID_PEER_RESPONSE');
  return { ok: true, service, integration: 'RESTAURANTE_NRF', protocol: '1', database: 'online' };
}
