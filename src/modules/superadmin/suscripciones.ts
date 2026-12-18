import {Router} from 'express';
import {z} from 'zod';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import {rows,transaction,insert} from '../../database/pool';
import {HttpError} from '../../shared/errors';
export const suscripcionesSaas=Router();
const id=z.string().regex(/^[1-9]\d{0,19}$/,'Identificador inválido');
const periodo=z.enum(['MENSUAL','ANUAL']);
const motivo=z.string().trim().min(5,'Indica un motivo de al menos 5 caracteres').max(500);
const revision=z.number().int().positive();
const estado=`CASE WHEN s.estado='CANCELADA' THEN 'CANCELADA' WHEN s.vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE s.estado END`;
const select=`SELECT CAST(s.id AS CHAR) id,CAST(s.empresa_id AS CHAR) empresa_id,CAST(s.plan_id AS CHAR) plan_id,e.nombre empresa,COALESCE(JSON_UNQUOTE(JSON_EXTRACT(s.plan_snapshot,'$.nombre')),p.nombre) plan,s.periodicidad,s.estado estado_guardado,${estado} estado,s.inicio,s.vencimiento,s.precio,s.moneda,s.plan_snapshot,s.prueba_utilizada,s.revision FROM saas_suscripciones s JOIN empresas e ON e.id=s.empresa_id JOIN saas_planes p ON p.id=s.plan_id`;
async function one(c:PoolConnection, sid:string){const [r]=await c.execute<RowDataPacket[]>(select+' WHERE s.id=?',[sid]);return r[0]!;}
async function plan(c:PoolConnection,pid:string,period:string){
 const [r]=await c.execute<RowDataPacket[]>('SELECT * FROM saas_planes WHERE id=? FOR UPDATE',[pid]);const p=r[0];
 if(!p||!Number(p.activo))throw new HttpError(409,'El plan no está activo');
 const precio=period==='MENSUAL'?p.precio_mensual:p.precio_anual;
 if(precio===null)throw new HttpError(409,'Periodicidad no disponible en el plan');
 const [m]=await c.execute<RowDataPacket[]>('SELECT modulo FROM saas_plan_modulos WHERE plan_id=? ORDER BY modulo',[pid]);
 return {precio:String(precio),dias:Number(p.dias_prueba),moneda:String(p.moneda),snapshot:JSON.stringify({id:pid,nombre:p.nombre,codigo:p.codigo,revision:p.revision,max_sucursales:p.max_sucursales,max_usuarios:p.max_usuarios,max_mesas:p.max_mesas,modulos:m.map(x=>x.modulo)})};
}
async function history(c:PoolConnection,actor:string,sid:string,action:string,reason:string,old:RowDataPacket|null){
 const next=await one(c,sid);
 await c.execute('INSERT INTO saas_suscripcion_historial(suscripcion_id,administrador_id,accion,motivo,anterior,nuevo) VALUES(?,?,?,?,?,?)',[sid,actor,action,reason,old?JSON.stringify(old):null,JSON.stringify(next)]);
 await c.execute('INSERT INTO saas_auditoria(administrador_id,empresa_id,accion,detalle) VALUES(?,?,?,?)',[actor,next.empresa_id,'suscripcion.'+action,JSON.stringify({id:sid,motivo:reason,revision:next.revision})]);
 return next;
}
// A single row per tenant; all mutations serialize on that row. Expiry is derived, never changes operational access.
suscripcionesSaas.get('/',async(req,res)=>{
 const q=z.object({q:z.string().trim().max(160).default(''),estado:z.enum(['TODAS','PRUEBA','ACTIVA','VENCIDA','CANCELADA','POR_VENCER']).default('TODAS'),pagina:z.coerce.number().int().min(1).max(100000).default(1)}).parse(req.query);
 const term='%'+q.q.replace(/[!%_]/g,v=>'!'+v)+'%';
 const filter=q.estado==='TODAS'?'':q.estado==='POR_VENCER'?` AND s.estado<>'CANCELADA' AND s.vencimiento>UTC_TIMESTAMP(6) AND s.vencimiento<=UTC_TIMESTAMP(6)+INTERVAL 7 DAY`:` AND (${estado})=?`;
 const params=[term,term,...(q.estado==='TODAS'||q.estado==='POR_VENCER'?[]:[q.estado])];
 const where=` WHERE e.es_demo=0 AND (e.nombre LIKE ? ESCAPE '!' OR p.nombre LIKE ? ESCAPE '!')${filter}`;
 const [count]=await rows('SELECT COUNT(*) total FROM saas_suscripciones s JOIN empresas e ON e.id=s.empresa_id JOIN saas_planes p ON p.id=s.plan_id'+where,params);
 const data=await rows(select+where+' ORDER BY s.vencimiento,s.id LIMIT 20 OFFSET ?',[...params,(q.pagina-1)*20]);
 const [summary]=await rows(`SELECT COUNT(*) total,COALESCE(SUM((${estado})='ACTIVA'),0) activas,COALESCE(SUM((${estado})='PRUEBA'),0) pruebas,COALESCE(SUM((${estado})='VENCIDA'),0) vencidas,COALESCE(SUM(s.estado<>'CANCELADA' AND s.vencimiento>UTC_TIMESTAMP(6) AND s.vencimiento<=UTC_TIMESTAMP(6)+INTERVAL 7 DAY),0) por_vencer FROM saas_suscripciones s JOIN empresas e ON e.id=s.empresa_id WHERE e.es_demo=0`);
 res.json({ok:true,data,total:Number(count?.total??0),summary});
});
suscripcionesSaas.get('/opciones',async(req,res)=>{
 const q=z.object({q:z.string().trim().max(160).default('')}).parse(req.query);const term='%'+q.q.replace(/[!%_]/g,v=>'!'+v)+'%';
 const empresas=await rows(`SELECT CAST(e.id AS CHAR) id,e.nombre FROM empresas e WHERE e.activo=1 AND e.es_demo=0 AND NOT EXISTS(SELECT 1 FROM saas_suscripciones s WHERE s.empresa_id=e.id) AND e.nombre LIKE ? ESCAPE '!' ORDER BY e.nombre LIMIT 100`,[term]);
 const planes=await rows('SELECT CAST(id AS CHAR) id,nombre,precio_mensual,precio_anual,dias_prueba FROM saas_planes WHERE activo=1 ORDER BY nombre');res.json({ok:true,empresas,planes});
});
suscripcionesSaas.post('/',async(req,res)=>{
 const b=z.object({empresa_id:id,plan_id:id,periodicidad:periodo,prueba:z.boolean(),motivo}).strict().parse(req.body);
 const data=await transaction(async c=>{
  const [e]=await c.execute<RowDataPacket[]>('SELECT activo,es_demo FROM empresas WHERE id=? FOR UPDATE',[b.empresa_id]);if(!e[0]||!Number(e[0].activo))throw new HttpError(409,'Empresa no disponible');
  if(Number(e[0].es_demo))throw new HttpError(409,'Las empresas demo no requieren suscripción.');
  const [existing]=await c.execute<RowDataPacket[]>('SELECT id FROM saas_suscripciones WHERE empresa_id=?',[b.empresa_id]);if(existing.length)throw new HttpError(409,'La empresa ya tiene una suscripción');
  const p=await plan(c,b.plan_id,b.periodicidad);if(b.prueba&&!p.dias)throw new HttpError(409,'Este plan no ofrece prueba');
  const interval=b.prueba?'DAY':b.periodicidad==='MENSUAL'?'MONTH':'YEAR';
  const sid=await insert(c,`INSERT INTO saas_suscripciones(empresa_id,plan_id,periodicidad,estado,inicio,vencimiento,precio,moneda,plan_snapshot,prueba_utilizada) VALUES(?,?,?,?,UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL ? ${interval}),?,?,?,?)`,[b.empresa_id,b.plan_id,b.periodicidad,b.prueba?'PRUEBA':'ACTIVA',b.prueba?p.dias:1,p.precio,p.moneda,p.snapshot,b.prueba?1:0]);
  return history(c,res.locals.actor,sid,'crear',b.motivo,null);
 });res.status(201).json({ok:true,data});
});
suscripcionesSaas.get('/:id/historial',async(req,res)=>{
 const sid=id.parse(req.params.id);const page=z.coerce.number().int().min(1).max(100000).default(1).parse(req.query.pagina);
 const data=await rows('SELECT CAST(h.id AS CHAR) id,h.accion,h.motivo,h.anterior,h.nuevo,h.creado_en,COALESCE(a.nombre,\'PayPhone SaaS\') administrador FROM saas_suscripcion_historial h LEFT JOIN saas_administradores a ON a.id=h.administrador_id WHERE h.suscripcion_id=? ORDER BY h.id DESC LIMIT 21 OFFSET ?',[sid,(page-1)*20]);res.json({ok:true,data:data.slice(0,20).map(h=>({...h,anterior:typeof h.anterior==='string'?JSON.parse(h.anterior):h.anterior,nuevo:typeof h.nuevo==='string'?JSON.parse(h.nuevo):h.nuevo})),mas:data.length>20});
});
suscripcionesSaas.patch('/:id',async(req,res)=>{
 const sid=id.parse(req.params.id);const b=z.discriminatedUnion('accion',[
 z.object({accion:z.literal('renovar'),revision,motivo}).strict(),
 z.object({accion:z.literal('cambiar'),revision,motivo,plan_id:id,periodicidad:periodo}).strict(),
 z.object({accion:z.literal('cancelar'),revision,motivo}).strict()
 ]).parse(req.body);
 const data=await transaction(async c=>{
  const [target]=await c.execute<RowDataPacket[]>('SELECT CAST(empresa_id AS CHAR) empresa_id FROM saas_suscripciones WHERE id=?',[sid]);
  if(!target[0])throw new HttpError(404,'Suscripción no encontrada');
  const [company]=await c.execute<RowDataPacket[]>('SELECT es_demo FROM empresas WHERE id=? FOR UPDATE',[String(target[0].empresa_id)]);
  if(!company[0]||Number(company[0].es_demo))throw new HttpError(409,'Las empresas demo no requieren renovación ni cambios de suscripción.');
  const [locked]=await c.execute<RowDataPacket[]>('SELECT id,revision FROM saas_suscripciones WHERE id=? FOR UPDATE',[sid]);if(!locked[0])throw new HttpError(404,'Suscripción no encontrada');if(Number(locked[0].revision)!==b.revision)throw new HttpError(409,'La suscripción cambió; actualiza antes de continuar');
  const old=await one(c,sid);
  if(b.accion==='cancelar'){
   if(old.estado==='CANCELADA')throw new HttpError(409,'Ya está cancelada');
   await c.execute("UPDATE saas_suscripciones SET estado='CANCELADA',revision=revision+1 WHERE id=?",[sid]);
  }else{
   const pid=b.accion==='cambiar'?b.plan_id:String(old.plan_id),period=b.accion==='cambiar'?b.periodicidad:String(old.periodicidad);
   if(b.accion==='cambiar'&&pid===String(old.plan_id)&&period===old.periodicidad)throw new HttpError(409,'Selecciona otro plan o periodicidad');
   // Do not silently discard remaining paid service on plan changes.
   if(b.accion==='cambiar'&&old.estado==='ACTIVA')throw new HttpError(409,'El período activo debe vencer antes de cambiar de plan. No se realizan prorrateos en esta versión.');
   const p=await plan(c,pid,period),unit=period==='MENSUAL'?'MONTH':'YEAR';
   if(b.accion==='renovar'&&old.estado==='ACTIVA'){p.precio=String(old.precio);p.moneda=String(old.moneda);p.snapshot=typeof old.plan_snapshot==='string'?old.plan_snapshot:JSON.stringify(old.plan_snapshot);}
   const start=b.accion==='renovar'&&old.estado==='ACTIVA'?'GREATEST(vencimiento,UTC_TIMESTAMP(6))':'UTC_TIMESTAMP(6)';
   await c.execute(`UPDATE saas_suscripciones SET plan_id=?,periodicidad=?,estado='ACTIVA',vencimiento=DATE_ADD(${start},INTERVAL 1 ${unit}),inicio=${b.accion==='renovar'&&old.estado==='ACTIVA'?'inicio':'UTC_TIMESTAMP(6)'},precio=?,moneda=?,plan_snapshot=?,revision=revision+1 WHERE id=?`,[pid,period,p.precio,p.moneda,p.snapshot,sid]);
  }
  return history(c,res.locals.actor,sid,b.accion,b.motivo,old);
 });res.json({ok:true,data});
});
