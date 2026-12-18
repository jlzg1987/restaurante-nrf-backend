import { randomUUID } from 'node:crypto';
import webpush from 'web-push';
import { env } from '../../config/env';
import { pool, rows } from '../../database/pool';
import { notificationPayload } from './payload';
import { validEndpoint } from './validation';

export async function startPushWorker():Promise<()=>Promise<void>> {
  if (!env.PUSH_ENABLED) return async()=>{};
  // Fallar al iniciar si la migración o las claves no están listas.
  await pool.query('SELECT id FROM push_suscripciones LIMIT 0');
  await pool.query('SELECT id FROM push_pendientes LIMIT 0');
  webpush.setVapidDetails(env.PUSH_VAPID_SUBJECT!,env.PUSH_VAPID_PUBLIC_KEY!,env.PUSH_VAPID_PRIVATE_KEY!);
  let stopped=false;
  let inFlight:Promise<void>|undefined;
  const run=async()=>{
    // Avisos operativos caducan en una hora; no enviar ráfagas históricas.
    await pool.execute('DELETE FROM push_pendientes WHERE creado_en<UTC_TIMESTAMP(6)-INTERVAL 1 HOUR OR intentos>=5');
    if (stopped) return;
    const lease=randomUUID();
    // Un lease por intento permite varios procesos sin enviar el mismo trabajo en paralelo.
    await pool.execute(`UPDATE push_pendientes SET lease_token=?,lease_hasta=UTC_TIMESTAMP(6)+INTERVAL 2 MINUTE,intentos=intentos+1
      WHERE siguiente_en<=UTC_TIMESTAMP(6) AND (lease_hasta IS NULL OR lease_hasta<UTC_TIMESTAMP(6))
      ORDER BY id LIMIT 6`,[lease]);
    const jobs=await rows('SELECT id,empresa_id,notificacion_id,suscripcion_id,intentos FROM push_pendientes WHERE lease_token=? ORDER BY id',[lease]);
    for (const job of jobs) {
      if (stopped) break;
      const id=String(job.id), sub=String(job.suscripcion_id);
      const finish=()=>pool.execute('DELETE FROM push_pendientes WHERE id=? AND lease_token=?',[id,lease]);
      // Revalidar propietarios, sucursal, permisos y destinatario al entregar.
      const [r]=await rows(`SELECT DISTINCT p.id,p.endpoint,p.p256dh,p.auth,n.tipo
        FROM push_suscripciones p
        JOIN usuarios u ON u.id=p.usuario_id AND u.activo=1
        JOIN miembros m ON m.usuario_id=u.id AND m.activo=1
        JOIN notificaciones_destinatarios d ON d.empresa_id=m.empresa_id AND d.miembro_id=m.id
        JOIN notificaciones n ON n.empresa_id=d.empresa_id AND n.id=d.notificacion_id
        JOIN empresas e ON e.id=n.empresa_id AND e.activo=1
        JOIN sucursales s ON s.empresa_id=n.empresa_id AND s.id=n.sucursal_id AND s.activo=1
        JOIN miembros_roles mr ON mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id AND mr.sucursal_id=n.sucursal_id
        JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id
        JOIN permisos pe ON pe.id=rp.permiso_id AND pe.codigo='notificaciones.leer'
        WHERE p.id=? AND n.empresa_id=? AND n.id=? AND d.leida_en IS NULL LIMIT 1`,
        [sub,String(job.empresa_id),String(job.notificacion_id)]);
      if (!r || !validEndpoint(r.endpoint)) { await finish(); continue; }
      try {
        await webpush.sendNotification({endpoint:r.endpoint,keys:{p256dh:r.p256dh,auth:r.auth}},
          notificationPayload(r.tipo,String(job.notificacion_id),String(job.empresa_id)),
          {TTL:3600,urgency:'high',timeout:10000});
        await finish();
      } catch(err) {
        const status=(err as {statusCode?:number}).statusCode;
        if(status===404||status===410){
          await pool.execute('DELETE FROM push_suscripciones WHERE id=?',[sub]);
          await finish();
        }else {
          // No imprimir endpoints, llaves ni respuestas del proveedor.
          console.warn('NRF Web Push entrega fallida',status??'network');
          const delay=Math.min(300,15*2**Number(job.intentos));
          await pool.execute(`UPDATE push_pendientes
            SET siguiente_en=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)),lease_token=NULL,lease_hasta=NULL
            WHERE id=? AND lease_token=?`,[delay,id,lease]);
        }
      }
    }
  };
  const tick=()=>{
    if(stopped||inFlight)return;
    inFlight=run().catch(e=>console.error('NRF Web Push worker',e?.code||'error')).finally(()=>{inFlight=undefined;});
  };
  const timer=setInterval(tick,4000);
  tick();
  return async()=>{stopped=true;clearInterval(timer);await inFlight;};
}
