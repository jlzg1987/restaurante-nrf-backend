import { ECDH } from 'node:crypto';
import { z } from 'zod';

// No se admiten destinos arbitrarios (SSRF). Proveedores Web Push de
// Chromium, Firefox, Safari y Windows; ampliar solo tras revisión.
export function validEndpoint(value: string): boolean {
  try {
    const u = new URL(value);
    const host = u.hostname.toLowerCase();
    return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
      !u.hash && u.pathname !== '/' &&
      (host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' ||
        host === 'push.apple.com' || host.endsWith('.push.apple.com') ||
        host === 'notify.windows.com' || host.endsWith('.notify.windows.com') ||
        host === 'wns.windows.com' || host.endsWith('.wns.windows.com'));
  } catch { return false; }
}
function base64url(value: string, length: number): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const b = Buffer.from(value, 'base64url');
  return b.length === length && b.toString('base64url') === value ? b : null;
}
function validP256dh(value: string) {
  const key = base64url(value, 65);
  if (!key || key[0] !== 4) return false;
  try { ECDH.convertKey(key, 'prime256v1'); return true; } catch { return false; }
}
export const endpointSchema = z.string().max(2048).refine(validEndpoint, 'Proveedor Web Push no admitido');
export const subscriptionSchema = z.object({
  endpoint: endpointSchema,
  keys: z.object({
    p256dh: z.string().refine(validP256dh, 'Clave pública inválida'),
    auth: z.string().refine(v => !!base64url(v, 16), 'Clave de autenticación inválida')
  }).strict()
}).strict();
