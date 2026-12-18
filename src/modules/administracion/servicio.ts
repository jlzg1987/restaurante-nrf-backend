import {enqueuePush} from '../push/outbox';
import {vigente,disponible} from './menu-vigencia';
import {mark} from '../../sockets/events';
import { Router } from 'express';
import { z } from 'zod';
import { RowDataPacket, PoolConnection } from 'mysql2/promise';
import { Context, id, requirePermission } from '../../middlewares/auth';
import { rows, transaction, insert } from '../../database/pool';
import { audit } from '../auditoria/service';
import { HttpError } from '../../shared/errors';

// Mounted only inside the authenticated, tenant-scoped operacion router.
export const servicio = Router();
const scope = (x: Pick<Context,'empresaId'|'sucursalId'>) => [x.empresaId, x.sucursalId];
const fail = (message: string, status = 409): never => { throw new HttpError(status, message); };
async function query(c: PoolConnection, sql: string, args: (string|number|null)[]) {
  const [r] = await c.execute<RowDataPacket[]>(sql, args); return r;
}
async function session(c: PoolConnection, x: Context, sid: string) {
  const [s] = await query(c, 'SELECT * FROM sesiones_consumo WHERE empresa_id=? AND sucursal_id=? AND id=? FOR UPDATE', [...scope(x),sid]);
  if (!s) return fail('Sesión no encontrada',404);
  if (s.estado !== 'ABIERTA') return fail('La sesión no admite nuevos pedidos');
  return s;
}
export async function notify(c: PoolConnection,x: Pick<Context,'empresaId'|'sucursalId'>,tipo: string,mensaje: string,permission: string | string[],recipient?:string) {
  const permissions=typeof permission==='string'?[permission]:permission;
  if(!permissions.length)return;
  const nid = await insert(c,'INSERT INTO notificaciones(empresa_id,sucursal_id,tipo,mensaje,prioridad) VALUES(?,?,?,?,?)',[...scope(x),tipo,mensaje,'NORMAL']);
  await c.execute(`INSERT INTO notificaciones_destinatarios(empresa_id,notificacion_id,miembro_id)
    SELECT DISTINCT m.empresa_id,?,m.id FROM miembros m JOIN usuarios u ON u.id=m.usuario_id AND u.activo=1
    JOIN miembros_roles mr ON mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id
    JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id JOIN permisos p ON p.id=rp.permiso_id
    WHERE m.empresa_id=? AND mr.sucursal_id=? AND m.activo=1 AND p.codigo IN (${permissions.map(()=>'?').join(',')}) AND (? IS NULL OR m.id=?)`,[nid,...scope(x),...permissions,recipient??null,recipient??null]);await enqueuePush(c,x.empresaId,nid);mark(c,x);
}
servicio.get('/mesas',requirePermission('servicio.leer'),async(req,res)=>{
  const x=req.ctx!;res.json({ok:true,data:await rows(`SELECT m.id,m.codigo,m.capacidad,m.estado,s.id sesion_id,s.comensales,s.estado estado_sesion,
   EXISTS(SELECT 1 FROM reservas r JOIN reservas_mesas rm ON rm.empresa_id=r.empresa_id AND rm.reserva_id=r.id WHERE r.empresa_id=m.empresa_id AND r.sucursal_id=m.sucursal_id AND rm.mesa_id=m.id AND r.estado IN ('PENDIENTE','CONFIRMADA','PRESENTE') AND NOT EXISTS(SELECT 1 FROM reservas_payphone rp WHERE rp.empresa_id=r.empresa_id AND rp.reserva_id=r.id AND rp.estado IN ('PENDIENTE','VENCIDO','REVISION') AND rp.vence<=UTC_TIMESTAMP(6)) AND r.fin>UTC_TIMESTAMP(6) AND r.inicio<=UTC_TIMESTAMP(6)) reservada,
   (SELECT COALESCE(SUM(ci.subtotal-ci.descuento+ci.impuesto),0) FROM cuentas a JOIN cuentas_items ci ON ci.empresa_id=a.empresa_id AND ci.cuenta_id=a.id WHERE a.empresa_id=m.empresa_id AND a.sucursal_id=m.sucursal_id AND a.sesion_id=s.id AND a.estado<>'ANULADA') consumo
   FROM mesas m LEFT JOIN sesiones_mesas sm ON sm.empresa_id=m.empresa_id AND sm.mesa_id=m.id AND sm.hasta IS NULL
   LEFT JOIN sesiones_consumo s ON s.empresa_id=sm.empresa_id AND s.id=sm.sesion_id AND s.sucursal_id=m.sucursal_id
   WHERE m.empresa_id=? AND m.sucursal_id=? ORDER BY m.codigo`,scope(x))});
});
servicio.post('/mesas/:id/abrir',requirePermission('servicio.abrir'),async(req,res)=>{
  const x=req.ctx!,mid=id.parse(req.params.id),d=z.object({comensales:z.number().int().min(1).max(65535)}).strict().parse(req.body);
  const result=await transaction(async c=>{
    const [m]=await query(c,'SELECT * FROM mesas WHERE empresa_id=? AND sucursal_id=? AND id=? FOR UPDATE',[...scope(x),mid]);
    if(!m)return fail('Mesa no encontrada',404);if(m.estado!=='DISPONIBLE')return fail('La mesa no está disponible');
    if(d.comensales>Number(m.capacidad))return fail('Cantidad superior a la capacidad de la mesa');
    const reserved=await query(c,`SELECT r.id FROM reservas r JOIN reservas_mesas rm ON rm.empresa_id=r.empresa_id AND rm.reserva_id=r.id WHERE r.empresa_id=? AND r.sucursal_id=? AND rm.mesa_id=? AND r.estado IN ('PENDIENTE','CONFIRMADA','PRESENTE') AND NOT EXISTS(SELECT 1 FROM reservas_payphone rp WHERE rp.empresa_id=r.empresa_id AND rp.reserva_id=r.id AND rp.estado IN ('PENDIENTE','VENCIDO','REVISION') AND rp.vence<=UTC_TIMESTAMP(6)) AND r.fin>UTC_TIMESTAMP(6) AND r.inicio<=UTC_TIMESTAMP(6) LIMIT 1`,[...scope(x),mid]);
    if(reserved.length)return fail('Mesa reservada en este horario');
    const sid=await insert(c,"INSERT INTO sesiones_consumo(empresa_id,sucursal_id,mesero_id,comensales,estado,abierta_en) VALUES(?,?,?,?,'ABIERTA',UTC_TIMESTAMP(6))",[...scope(x),x.miembroId,d.comensales]);
    await c.execute('INSERT INTO sesiones_mesas(empresa_id,sesion_id,mesa_id,desde) VALUES(?,?,?,UTC_TIMESTAMP(6))',[x.empresaId,sid,mid]);
    await c.execute("UPDATE mesas SET estado='OCUPADA' WHERE empresa_id=? AND sucursal_id=? AND id=?",[...scope(x),mid]);
    const cuentaId=await insert(c,"INSERT INTO cuentas(empresa_id,sucursal_id,sesion_id,estado) VALUES(?,?,?,'ABIERTA')",[...scope(x),sid]);
    await audit(c,x,'ABRIR','sesiones_consumo',sid,null,{mesa_id:mid,comensales:d.comensales,cuentaId});return {sesionId:sid,cuentaId};
  });res.status(201).json({ok:true,data:result});
});
servicio.get('/menu',requirePermission('servicio.leer'),async(req,res)=>{
  const x=req.ctx!;res.json({ok:true,data:await rows(`SELECT mp.id,mp.precio,p.nombre,m.nombre menu,mp.estacion_id,e.nombre estacion,m.modalidad,cat.nombre categoria,p.descripcion
    FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id JOIN platos p ON p.empresa_id=mp.empresa_id AND p.id=mp.plato_id JOIN categorias_menu cat ON cat.empresa_id=p.empresa_id AND cat.id=p.categoria_id LEFT JOIN estaciones e ON e.empresa_id=mp.empresa_id AND e.id=mp.estacion_id AND e.sucursal_id=m.sucursal_id
    WHERE m.empresa_id=? AND m.sucursal_id=? AND ${vigente('m')} AND ${disponible('m')} AND p.activo=1 AND cat.activo=1 AND (mp.estacion_id IS NULL OR e.activo=1) ORDER BY m.nombre,p.nombre`,scope(x))});
});
export async function confirm(c:PoolConnection,x:Pick<Context,'empresaId'|'sucursalId'> & {miembroId:string|null},pid:string,sid:string) {
  const [account]=await query(c,"SELECT id FROM cuentas WHERE empresa_id=? AND sucursal_id=? AND sesion_id=? AND estado='ABIERTA' FOR UPDATE",[...scope(x),sid]);
  if(!account)return fail('No hay una cuenta abierta');
  const [count]=await query(c,"SELECT COUNT(*) n FROM cuentas WHERE empresa_id=? AND sucursal_id=? AND sesion_id=? AND estado='ABIERTA'",[...scope(x),sid]);
  if(Number(count?.n)!==1)return fail('La sesión tiene cuentas divididas; no soportado en C03');
  await c.execute(`INSERT INTO cuentas_items(empresa_id,cuenta_id,item_id,cantidad,subtotal,descuento,impuesto)
    SELECT empresa_id,?,id,cantidad,cantidad*precio_unitario,descuento,impuesto FROM pedidos_items WHERE empresa_id=? AND pedido_id=? AND estado='PENDIENTE'`,[String(account.id),x.empresaId,pid]);
  await c.execute("UPDATE pedidos_items SET estado='CONFIRMADO' WHERE empresa_id=? AND pedido_id=? AND estado='PENDIENTE'",[x.empresaId,pid]);
  await c.execute("INSERT INTO items_eventos(empresa_id,item_id,miembro_id,estado_anterior,estado_nuevo) SELECT empresa_id,id,?,'PENDIENTE','CONFIRMADO' FROM pedidos_items WHERE empresa_id=? AND pedido_id=?",[x.miembroId,x.empresaId,pid]);
  await c.execute("UPDATE pedidos SET estado='CONFIRMADO',autorizado_por=?,confirmado_en=UTC_TIMESTAMP(6) WHERE empresa_id=? AND sucursal_id=? AND id=?",[x.miembroId,...scope(x),pid]);
  await audit(c,x,'CONFIRMAR','pedidos',pid,{estado:'PENDIENTE'},{estado:'CONFIRMADO'});
  await notify(c,x,'COMANDA_NUEVA',`Pedido #${pid} confirmado`,'comandas.preparar');
}
const order=z.object({sesion_id:id,clave:z.string().uuid(),directo:z.boolean(),items:z.array(z.object({menu_plato_id:id,cantidad:z.number().int().min(1).max(99),observaciones:z.string().trim().max(500).optional()}).strict()).min(1).max(30)}).strict();
servicio.post('/pedidos',requirePermission('servicio.pedir'),async(req,res)=>{
  const x=req.ctx!,d=order.parse(req.body); // El permiso servicio.pedir autoriza exclusivamente este canal manual MESERO.
  const result=await transaction(async c=>{
    const [existing]=await query(c,'SELECT id,sesion_id,sucursal_id,registrado_por FROM pedidos WHERE empresa_id=? AND clave_idempotencia=?',[x.empresaId,d.clave]);
    if(existing){if(String(existing.sucursal_id)!==x.sucursalId||String(existing.sesion_id)!==d.sesion_id||String(existing.registrado_por)!==x.miembroId)return fail('Clave de pedido ya utilizada');return String(existing.id);}
    await session(c,x,d.sesion_id);
    const [retry]=await query(c,'SELECT id,sesion_id,sucursal_id,registrado_por FROM pedidos WHERE empresa_id=? AND clave_idempotencia=? FOR UPDATE',[x.empresaId,d.clave]);
    if(retry){if(String(retry.sucursal_id)!==x.sucursalId||String(retry.sesion_id)!==d.sesion_id||String(retry.registrado_por)!==x.miembroId)return fail('Clave de pedido ya utilizada');return String(retry.id);}
    const pid=await insert(c,"INSERT INTO pedidos(empresa_id,sucursal_id,sesion_id,registrado_por,canal,tipo,estado,clave_idempotencia) VALUES(?,?,?,?,'MESERO','MESA','PENDIENTE',?)",[...scope(x),d.sesion_id,x.miembroId,d.clave]);
    for(const i of d.items){const [p]=await query(c,`SELECT mp.precio,mp.plato_id,p.nombre,mp.estacion_id,m.modalidad,m.nombre menu_nombre FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id JOIN platos p ON p.empresa_id=mp.empresa_id AND p.id=mp.plato_id JOIN categorias_menu cat ON cat.empresa_id=p.empresa_id AND cat.id=p.categoria_id LEFT JOIN estaciones e ON e.empresa_id=mp.empresa_id AND e.id=mp.estacion_id AND e.sucursal_id=m.sucursal_id WHERE m.empresa_id=? AND m.sucursal_id=? AND mp.id=? AND ${vigente('m')} AND ${disponible('m')} AND p.activo=1 AND cat.activo=1 AND (mp.estacion_id IS NULL OR e.activo=1) FOR UPDATE`,[...scope(x),i.menu_plato_id]);
      if(!p)return fail('Un plato ya no está disponible');
      const itemId=await insert(c,"INSERT INTO pedidos_items(empresa_id,pedido_id,plato_id,estacion_id,nombre_snapshot,cantidad,precio_unitario,observaciones,estado) VALUES(?,?,?,?,?,?,?,?,'PENDIENTE')",[x.empresaId,pid,p.plato_id,p.estacion_id,p.nombre,i.cantidad,p.precio,i.observaciones||null]);
      await c.execute('INSERT INTO pedido_item_catalogo(empresa_id,item_id,menu_plato_id,modalidad,menu_nombre) VALUES(?,?,?,?,?)',[x.empresaId,itemId,i.menu_plato_id,p.modalidad,p.menu_nombre]);}
    await audit(c,x,'CREAR','pedidos',pid,null,{sesion_id:d.sesion_id,items:d.items});await confirm(c,x,pid,d.sesion_id);await notify(c,x,'PEDIDO_MESERO',`Pedido #${pid} confirmado por mesero`,'caja.leer');return pid;
  });res.status(201).json({ok:true,id:result});
});
servicio.get('/pendientes',requirePermission('servicio.leer'),async(req,res)=>{const x=req.ctx!;res.json({ok:true,data:await rows(`SELECT p.id,p.sesion_id,p.creado_en,GROUP_CONCAT(CONCAT(i.cantidad,' × ',i.nombre_snapshot) SEPARATOR '; ') detalle,SUM(i.cantidad*i.precio_unitario) total FROM pedidos p JOIN pedidos_items i ON i.empresa_id=p.empresa_id AND i.pedido_id=p.id WHERE p.empresa_id=? AND p.sucursal_id=? AND p.estado='PENDIENTE' GROUP BY p.id,p.sesion_id,p.creado_en ORDER BY p.id`,scope(x))});});
servicio.post('/pedidos/:id/autorizar',requirePermission('pedidos.autorizar'),async(req,res)=>{
  const x=req.ctx!,pid=id.parse(req.params.id);await transaction(async c=>{const [ref]=await query(c,'SELECT sesion_id FROM pedidos WHERE empresa_id=? AND sucursal_id=? AND id=?',[...scope(x),pid]);if(!ref?.sesion_id)return fail('Pedido no encontrado',404);const sid=String(ref.sesion_id);await session(c,x,sid);const [p]=await query(c,'SELECT estado FROM pedidos WHERE empresa_id=? AND sucursal_id=? AND id=? FOR UPDATE',[...scope(x),pid]);if(p?.estado!=='PENDIENTE')return fail('Pedido ya procesado');
    // Pending orders are validated against the current daily menu again.
    const items=await query(c,"SELECT plato_id,estacion_id FROM pedidos_items WHERE empresa_id=? AND pedido_id=? AND estado='PENDIENTE' FOR UPDATE",[x.empresaId,pid]);
    if(!items.length)return fail('Pedido sin productos pendientes');
    for(const item of items){const available=await query(c,`SELECT mp.id FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id JOIN platos pl ON pl.empresa_id=mp.empresa_id AND pl.id=mp.plato_id JOIN categorias_menu cat ON cat.empresa_id=pl.empresa_id AND cat.id=pl.categoria_id LEFT JOIN estaciones e ON e.empresa_id=mp.empresa_id AND e.id=mp.estacion_id AND e.sucursal_id=m.sucursal_id WHERE m.empresa_id=? AND m.sucursal_id=? AND ${vigente('m')} AND ${disponible('m')} AND mp.plato_id=? AND pl.activo=1 AND cat.activo=1 AND mp.estacion_id <=> ? AND (mp.estacion_id IS NULL OR e.activo=1) FOR UPDATE`,[...scope(x),String(item.plato_id),item.estacion_id==null?null:String(item.estacion_id)]);if(!available.length)return fail('Un plato del pedido ya no está disponible');}
    await confirm(c,x,pid,sid);});res.json({ok:true});
});
servicio.post('/pedidos/:id/rechazar',requirePermission('pedidos.autorizar'),async(req,res)=>{const x=req.ctx!,pid=id.parse(req.params.id),d=z.object({motivo:z.string().trim().min(3).max(500)}).strict().parse(req.body);await transaction(async c=>{const [p]=await query(c,'SELECT estado FROM pedidos WHERE empresa_id=? AND sucursal_id=? AND id=? FOR UPDATE',[...scope(x),pid]);if(p?.estado!=='PENDIENTE')return fail('Solo puede rechazar pedidos pendientes');await c.execute("INSERT INTO items_eventos(empresa_id,item_id,miembro_id,estado_anterior,estado_nuevo,motivo) SELECT empresa_id,id,?,'PENDIENTE','CANCELADO',? FROM pedidos_items WHERE empresa_id=? AND pedido_id=?",[x.miembroId,d.motivo,x.empresaId,pid]);await c.execute("UPDATE pedidos_items SET estado='CANCELADO' WHERE empresa_id=? AND pedido_id=?",[x.empresaId,pid]);await c.execute("UPDATE pedidos SET estado='CANCELADO' WHERE empresa_id=? AND sucursal_id=? AND id=?",[...scope(x),pid]);await audit(c,x,'RECHAZAR','pedidos',pid,{estado:'PENDIENTE'},{estado:'CANCELADO',motivo:d.motivo});});res.json({ok:true});});
servicio.get('/comandas',requirePermission('comandas.leer'),async(req,res)=>{const x=req.ctx!;res.json({ok:true,data:await rows(`SELECT i.id,i.pedido_id,p.tipo,i.nombre_snapshot,i.cantidad,i.observaciones,i.estado,i.estacion_id,e.nombre estacion,pc.modalidad modalidad_menu,pc.menu_nombre,p.confirmado_en, (SELECT GROUP_CONCAT(m.codigo SEPARATOR ', ') FROM sesiones_mesas sm JOIN mesas m ON m.empresa_id=sm.empresa_id AND m.id=sm.mesa_id WHERE sm.empresa_id=p.empresa_id AND sm.sesion_id=p.sesion_id AND sm.hasta IS NULL) mesa FROM pedidos_items i JOIN pedidos p ON p.empresa_id=i.empresa_id AND p.id=i.pedido_id LEFT JOIN pedido_item_catalogo pc ON pc.empresa_id=i.empresa_id AND pc.item_id=i.id LEFT JOIN estaciones e ON e.empresa_id=i.empresa_id AND e.id=i.estacion_id AND e.sucursal_id=p.sucursal_id WHERE p.empresa_id=? AND p.sucursal_id=? AND p.estado IN ('CONFIRMADO','EN_PROCESO') AND i.estado IN ('CONFIRMADO','EN_PREPARACION','LISTO') ORDER BY p.confirmado_en,i.id`,scope(x))});});
// El llamador mantiene bloqueados el pedido y sus ítems durante la transición.
async function applyItemState(c:PoolConnection,x:Context,pid:string,iid:string,prior:string,estado:string){
 await c.execute('UPDATE pedidos_items SET estado=? WHERE empresa_id=? AND pedido_id=? AND id=?',[estado,x.empresaId,pid,iid]);
 await c.execute('INSERT INTO items_eventos(empresa_id,item_id,miembro_id,estado_anterior,estado_nuevo) VALUES(?,?,?,?,?)',[x.empresaId,iid,x.miembroId,prior,estado]);
 await audit(c,x,'ESTADO','pedidos_items',iid,{estado:prior},{estado});
}
async function updateOrderProgress(c:PoolConnection,x:Context,pid:string){const [remaining]=await query(c,"SELECT COUNT(*) n FROM pedidos_items WHERE empresa_id=? AND pedido_id=? AND estado NOT IN ('ENTREGADO','CANCELADO')",[x.empresaId,pid]);await c.execute('UPDATE pedidos SET estado=? WHERE empresa_id=? AND sucursal_id=? AND id=?',[Number(remaining?.n)===0?'COMPLETADO':'EN_PROCESO',...scope(x),pid]);}
servicio.post('/comandas/:id/estado',async(req,res)=>{
 const x=req.ctx!,iid=id.parse(req.params.id),d=z.object({estado:z.enum(['EN_PREPARACION','LISTO','ENTREGADO'])}).strict().parse(req.body);if(!x.permisos.has(d.estado==='ENTREGADO'?'comandas.entregar':'comandas.preparar'))return fail('Permiso insuficiente',403);
 await transaction(async c=>{const [ref]=await query(c,`SELECT p.id pedido_id FROM pedidos_items i JOIN pedidos p ON p.empresa_id=i.empresa_id AND p.id=i.pedido_id WHERE p.empresa_id=? AND p.sucursal_id=? AND i.id=?`,[...scope(x),iid]);if(!ref)return fail('Comanda no encontrada',404);const pid=String(ref.pedido_id);
 const [p]=await query(c,'SELECT estado,tipo,canal FROM pedidos WHERE empresa_id=? AND sucursal_id=? AND id=? FOR UPDATE',[...scope(x),pid]);if(p?.tipo!=='MESA'&&d.estado==='ENTREGADO')return fail('Confirme entrega desde Delivery / retiro');if(!p||!['CONFIRMADO','EN_PROCESO'].includes(p.estado))return fail('Pedido no activo');const [i]=await query(c,'SELECT estado,nombre_snapshot FROM pedidos_items WHERE empresa_id=? AND pedido_id=? AND id=? FOR UPDATE',[x.empresaId,pid,iid]);if(!i)return fail('Ítem no encontrado',404);const prior={EN_PREPARACION:'CONFIRMADO',LISTO:'EN_PREPARACION',ENTREGADO:'LISTO'}[d.estado];if(i.estado!==prior)return fail('Transición de estado no permitida');
 await applyItemState(c,x,pid,iid,prior,d.estado);await updateOrderProgress(c,x,pid);if(d.estado==='LISTO'){
 if(p.canal==='WEB'&&p.tipo!=='MESA'){
  const [pending]=await query(c,"SELECT COUNT(*) n FROM pedidos_items WHERE empresa_id=? AND pedido_id=? AND estado NOT IN ('LISTO','ENTREGADO','CANCELADO')",[x.empresaId,pid]);
  if(Number(pending?.n)===0){const [delivery]=await query(c,'SELECT id,estado,repartidor_id FROM entregas WHERE empresa_id=? AND pedido_id=? FOR UPDATE',[x.empresaId,pid]);if(delivery?.estado==='PENDIENTE'){await c.execute("UPDATE entregas SET estado='LISTO' WHERE empresa_id=? AND pedido_id=?",[x.empresaId,pid]);await notify(c,x,'PEDIDO_WEB_LISTO',`Pedido web #${pid} listo para ${p.tipo==='DELIVERY'?'despacho':'retiro'}`,['caja.leer','empresa.editar','delivery.gestionar','comandas.entregar']);if(delivery.repartidor_id){const [driver]=await query(c,'SELECT rd.miembro_id FROM repartidores_delivery rd JOIN miembros m ON m.empresa_id=rd.empresa_id AND m.id=rd.miembro_id AND m.activo=1 JOIN usuarios u ON u.id=m.usuario_id AND u.activo=1 WHERE rd.empresa_id=? AND rd.sucursal_id=? AND rd.miembro_id=? AND rd.activo=1',[...scope(x),String(delivery.repartidor_id)]);if(driver)await notify(c,x,'PEDIDO_WEB_REPARTIDOR',`Pedido #${pid} listo para despacho`,'delivery.repartir',String(delivery.repartidor_id));}await audit(c,x,'ESTADO','entregas',String(delivery.id),{estado:'PENDIENTE'},{estado:'LISTO'});}}
 }else{const [m]=p.tipo==='MESA'?await query(c,`SELECT GROUP_CONCAT(m.codigo ORDER BY m.codigo SEPARATOR ' + ') mesas FROM pedidos p JOIN sesiones_mesas sm ON sm.empresa_id=p.empresa_id AND sm.sesion_id=p.sesion_id AND sm.hasta IS NULL JOIN mesas m ON m.empresa_id=sm.empresa_id AND m.id=sm.mesa_id AND m.sucursal_id=p.sucursal_id WHERE p.empresa_id=? AND p.sucursal_id=? AND p.id=?`,[...scope(x),pid]):[];await notify(c,x,'PLATO_LISTO',`${i.nombre_snapshot} listo · Pedido #${pid}${m?.mesas?' · '+m.mesas:''}`,'comandas.entregar');}
}});res.json({ok:true});
});
// C01.05: entrega de todos los ítems LISTO de una única sesión; no crea ni duplica comandas.
servicio.post('/sesiones/:id/entregar-listos',requirePermission('comandas.entregar'),async(req,res)=>{
 const x=req.ctx!,sid=id.parse(req.params.id);const result=await transaction(async c=>{
 const [sess]=await query(c,"SELECT estado FROM sesiones_consumo WHERE empresa_id=? AND sucursal_id=? AND id=? FOR UPDATE",[...scope(x),sid]);if(!sess)return fail('Sesión no encontrada',404);if(!['ABIERTA','CUENTA_SOLICITADA'].includes(sess.estado))return fail('Sesión no activa');
 const pedidos=await query(c,"SELECT CAST(id AS CHAR) id FROM pedidos WHERE empresa_id=? AND sucursal_id=? AND sesion_id=? AND tipo='MESA' AND estado IN ('CONFIRMADO','EN_PROCESO') ORDER BY id FOR UPDATE",[...scope(x),sid]);let entregados=0;const ids:string[]=[];
 for(const p of pedidos){const pid=String(p.id);const items=await query(c,"SELECT CAST(id AS CHAR) id FROM pedidos_items WHERE empresa_id=? AND pedido_id=? AND estado='LISTO' ORDER BY id FOR UPDATE",[x.empresaId,pid]);if(!items.length)continue;
 for(const item of items){const iid=String(item.id);await applyItemState(c,x,pid,iid,'LISTO','ENTREGADO');entregados++;ids.push(iid);}
 await updateOrderProgress(c,x,pid);}
 if(entregados)mark(c,x);return {entregados,ids};});res.json({ok:true,data:result});
});
servicio.get('/notificaciones',requirePermission('notificaciones.leer'),async(req,res)=>{const x=req.ctx!;res.json({ok:true,data:await rows(`SELECT n.id,n.tipo,n.mensaje,n.creado_en,d.leida_en FROM notificaciones n JOIN notificaciones_destinatarios d ON d.empresa_id=n.empresa_id AND d.notificacion_id=n.id WHERE n.empresa_id=? AND n.sucursal_id=? AND d.miembro_id=? ORDER BY n.id DESC LIMIT 100`,[...scope(x),x.miembroId])});});
servicio.post('/notificaciones/:id/leer',requirePermission('notificaciones.leer'),async(req,res)=>{const x=req.ctx!,nid=id.parse(req.params.id);await transaction(async c=>{await c.execute(`UPDATE notificaciones_destinatarios d JOIN notificaciones n ON n.empresa_id=d.empresa_id AND n.id=d.notificacion_id SET d.leida_en=COALESCE(d.leida_en,UTC_TIMESTAMP(6)) WHERE n.empresa_id=? AND n.sucursal_id=? AND n.id=? AND d.miembro_id=?`,[...scope(x),nid,x.miembroId]);});res.json({ok:true});});

// A29: add a free table to an active session or transfer its sole table.
servicio.post('/mesas/:id/reorganizar',requirePermission('servicio.abrir'),async(req,res)=>{
 const x=req.ctx!,mid=id.parse(req.params.id),d=z.object({destino:id,accion:z.enum(['UNIR','TRASLADAR']),comensales:z.number().int().min(1).max(65535).optional()}).strict().parse(req.body);
 if(mid===d.destino)fail('Seleccione otra mesa');
 await transaction(async c=>{
 const [ref]=await query(c,`SELECT s.id FROM sesiones_consumo s JOIN sesiones_mesas sm ON sm.empresa_id=s.empresa_id AND sm.sesion_id=s.id AND sm.hasta IS NULL WHERE s.empresa_id=? AND s.sucursal_id=? AND sm.mesa_id=?`,[...scope(x),mid]);
 if(!ref)return fail('Mesa sin sesión');const sid=String(ref.id),s=await session(c,x,sid);
 if(s.reserva_id||s.token_hash||s.token_revocado_en)fail('No se permite reorganizar una sesión con reserva o QR emitido');
 const ms=await query(c,`SELECT m.* FROM mesas m WHERE m.empresa_id=? AND m.sucursal_id=? AND (m.id IN (?,?) OR m.id IN (SELECT mesa_id FROM sesiones_mesas WHERE empresa_id=? AND sesion_id=? AND hasta IS NULL)) ORDER BY m.id FOR UPDATE`,[...scope(x),mid,d.destino,x.empresaId,sid]);
 const source=ms.find(v=>String(v.id)===mid),dest=ms.find(v=>String(v.id)===d.destino);
 if(source?.estado!=='OCUPADA'||dest?.estado!=='DISPONIBLE')return fail('La mesa destino debe estar disponible');
 const active=await query(c,'SELECT mesa_id FROM sesiones_mesas WHERE empresa_id=? AND sesion_id=? AND hasta IS NULL',[x.empresaId,sid]);
 if(!active.some(v=>String(v.mesa_id)===mid))fail('La mesa cambió de sesión');
 const reserved=await query(c,`SELECT r.id FROM reservas r JOIN reservas_mesas rm ON rm.empresa_id=r.empresa_id AND rm.reserva_id=r.id WHERE r.empresa_id=? AND r.sucursal_id=? AND rm.mesa_id=? AND r.estado IN ('PENDIENTE','CONFIRMADA','PRESENTE') AND NOT EXISTS(SELECT 1 FROM reservas_payphone rp WHERE rp.empresa_id=r.empresa_id AND rp.reserva_id=r.id AND rp.estado IN ('PENDIENTE','VENCIDO','REVISION') AND rp.vence<=UTC_TIMESTAMP(6)) AND r.inicio<=UTC_TIMESTAMP(6) AND r.fin>UTC_TIMESTAMP(6)`,[...scope(x),d.destino]);if(reserved.length)fail('Mesa reservada');
 const totalCapacidad=d.accion==='UNIR'?ms.reduce((total,m)=>total+(active.some(a=>String(a.mesa_id)===String(m.id))||String(m.id)===d.destino?Number(m.capacidad):0),0):Number(dest.capacidad);
 const totalComensales=d.comensales??Number(s.comensales);
 if(totalComensales>totalCapacidad)fail('Comensales superiores a la capacidad total');
 if(d.accion==='TRASLADAR'){if(active.length!==1||Number(dest.capacidad)<Number(s.comensales))fail('Traslado requiere una sola mesa y capacidad suficiente');await c.execute('UPDATE sesiones_mesas SET hasta=UTC_TIMESTAMP(6) WHERE empresa_id=? AND sesion_id=? AND mesa_id=? AND hasta IS NULL',[x.empresaId,sid,mid]);await c.execute("UPDATE mesas SET estado='DISPONIBLE' WHERE empresa_id=? AND sucursal_id=? AND id=?",[...scope(x),mid]);}
 await c.execute('INSERT INTO sesiones_mesas(empresa_id,sesion_id,mesa_id,desde) VALUES(?,?,?,UTC_TIMESTAMP(6))',[x.empresaId,sid,d.destino]);await c.execute("UPDATE mesas SET estado='OCUPADA' WHERE empresa_id=? AND sucursal_id=? AND id=?",[...scope(x),d.destino]);if(totalComensales!==Number(s.comensales))await c.execute('UPDATE sesiones_consumo SET comensales=? WHERE empresa_id=? AND sucursal_id=? AND id=?',[totalComensales,...scope(x),sid]);await audit(c,x,d.accion,'sesiones_consumo',sid,{mesa_id:mid,comensales:Number(s.comensales)},{mesa_id:d.destino,comensales:totalComensales});mark(c,x);
 });res.json({ok:true});
});

// Adjust the actual guest count without changing physical table capacity or accounts.
servicio.post('/sesiones/:id/comensales',requirePermission('servicio.abrir'),async(req,res)=>{
 const x=req.ctx!,sid=id.parse(req.params.id),d=z.object({comensales:z.number().int().min(1).max(65535)}).strict().parse(req.body);
 await transaction(async c=>{
  const s=await session(c,x,sid);
  const ms=await query(c,`SELECT m.id,m.capacidad,m.estado FROM sesiones_mesas sm JOIN mesas m ON m.empresa_id=sm.empresa_id AND m.id=sm.mesa_id WHERE sm.empresa_id=? AND sm.sesion_id=? AND sm.hasta IS NULL AND m.sucursal_id=? ORDER BY m.id FOR UPDATE`,[x.empresaId,sid,x.sucursalId]);
  if(!ms.length||ms.some(m=>m.estado!=='OCUPADA'))fail('No hay mesas en atención');
  if(d.comensales>ms.reduce((n,m)=>n+Number(m.capacidad),0))fail('Comensales superiores a la capacidad total');
  await c.execute('UPDATE sesiones_consumo SET comensales=? WHERE empresa_id=? AND sucursal_id=? AND id=?',[d.comensales,...scope(x),sid]);
  await audit(c,x,'ACTUALIZAR_COMENSALES','sesiones_consumo',sid,{comensales:Number(s.comensales)},d);mark(c,x);
 });res.json({ok:true});
});
