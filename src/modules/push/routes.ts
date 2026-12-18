import { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authenticate } from '../../middlewares/auth';
import { env } from '../../config/env';
import { pool } from '../../database/pool';
import { HttpError } from '../../shared/errors';
import { endpointSchema, subscriptionSchema } from './validation';

export const push = Router();
push.use(authenticate, rateLimit({ windowMs: 60_000, limit: 60, keyGenerator:req=>req.usuarioId! }));
push.get('/config', (_req, res) => res.json({ok:true, enabled:env.PUSH_ENABLED, publicKey:env.PUSH_ENABLED ? env.PUSH_VAPID_PUBLIC_KEY : null}));
push.post('/suscripciones', async (req,res) => {
  if (!env.PUSH_ENABLED) throw new HttpError(503,'Notificaciones push aún no configuradas');
  const s = subscriptionSchema.parse(req.body);
  const hash = createHash('sha256').update(s.endpoint).digest();
  // Una suscripción de navegador pertenece a un solo usuario; se rota su id
  // cuando cambia el propietario para invalidar cualquier entrega anterior.
  await pool.execute(`INSERT INTO push_suscripciones(id,usuario_id,endpoint_hash,endpoint,p256dh,auth)
    VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE
    id=IF(usuario_id=VALUES(usuario_id) AND p256dh=VALUES(p256dh) AND auth=VALUES(auth),id,VALUES(id)),
    usuario_id=VALUES(usuario_id),endpoint=VALUES(endpoint),p256dh=VALUES(p256dh),auth=VALUES(auth),actualizado_en=UTC_TIMESTAMP(6)`,
    [randomUUID(),req.usuarioId!,hash,s.endpoint,s.keys.p256dh,s.keys.auth]);
  res.json({ok:true});
});
push.post('/desactivar', async (req,res) => {
  const {endpoint} = z.object({endpoint:endpointSchema}).strict().parse(req.body);
  if (env.PUSH_ENABLED) {
    await pool.execute('DELETE FROM push_suscripciones WHERE usuario_id=? AND endpoint_hash=?',
      [req.usuarioId!,createHash('sha256').update(endpoint).digest()]);
  }
  res.json({ok:true});
});
