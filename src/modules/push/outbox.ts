import type { PoolConnection } from 'mysql2/promise';
import { env } from '../../config/env';

// Se encola en la misma transacción que genera la notificación original.
// Jamás se contacta a un proveedor push antes de confirmar la operación.
export async function enqueuePush(c:PoolConnection, empresaId:string, notificacionId:string) {
  if (!env.PUSH_ENABLED) return;
  await c.execute(`INSERT IGNORE INTO push_pendientes(empresa_id,notificacion_id,suscripcion_id,creado_en,siguiente_en)
    SELECT DISTINCT d.empresa_id,d.notificacion_id,p.id,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)
    FROM notificaciones_destinatarios d
    JOIN miembros m ON m.empresa_id=d.empresa_id AND m.id=d.miembro_id
    JOIN push_suscripciones p ON p.usuario_id=m.usuario_id
    WHERE d.empresa_id=? AND d.notificacion_id=?`,[empresaId,notificacionId]);
}
