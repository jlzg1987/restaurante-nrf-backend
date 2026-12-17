import {limiteLicencia} from '../superadmin/licencias';
import {Router} from 'express';
import rateLimit from 'express-rate-limit';
import {z} from 'zod';
import {authenticate,tenant,requirePermission,context,id} from '../../middlewares/auth';
import {rows,insert} from '../../database/pool';
import {transaction,q,scope,fail} from './caja';
import {courierRole} from './repartidores';
import {audit} from '../auditoria/service';
export const repartidorMultiempresa=Router();
repartidorMultiempresa.use(authenticate);
const permissions=['delivery.gestionar','agenda.configurar','usuarios.leer','roles.asignar','delivery.repartir','roles.crear','notificaciones.leer'];
const input=z.object({cedula:z.string().regex(/^\d{10}$/),telefono:z.string().trim().min(5).max(30),transporte:z.enum(['MOTO','AUTO','BICICLETA','OTRO']),placa:z.string().trim().max(30).default('')}).strict();
const lookupLimit=rateLimit({windowMs:60_000,limit:30});
repartidorMultiempresa.post('/consultar',tenant,...permissions.map(requirePermission),lookupLimit,async(req,res)=>{
 const {cedula}=z.object({cedula:z.string().regex(/^\d{10}$/)}).strict().parse(req.body);
 const [r]=await rows('SELECT usuario_id FROM repartidor_identidades WHERE cedula=?',[cedula]);
 const legacy=await rows('SELECT DISTINCT m.usuario_id FROM repartidores_delivery rd JOIN miembros m ON m.empresa_id=rd.empresa_id AND m.id=rd.miembro_id WHERE TRIM(rd.cedula)=?',[cedula]);
 res.json({ok:true,estado:r?'EXISTENTE':legacy.length?'REVISAR':'NUEVO'});
});
repartidorMultiempresa.post('/solicitar',tenant,...permissions.map(requirePermission),lookupLimit,async(req,res)=>{
 const x=req.ctx!,d=input.parse(req.body);
 await transaction(async c=>{
  const [r]=await q(c,'SELECT ri.usuario_id FROM repartidor_identidades ri JOIN usuarios u ON u.id=ri.usuario_id AND u.activo=1 WHERE ri.cedula=? FOR UPDATE',[d.cedula]);
  if(!r)return fail('No hay una identidad habilitada para vinculación. Si es un repartidor nuevo, utilice Nuevo repartidor; si es histórico, revise su identidad.',404);
  const uid=String(r.usuario_id);
  const [profile]=await q(c,'SELECT rd.activo FROM repartidores_delivery rd JOIN miembros m ON m.empresa_id=rd.empresa_id AND m.id=rd.miembro_id WHERE rd.empresa_id=? AND rd.sucursal_id=? AND m.usuario_id=?',[...scope(x),uid]);
  if(profile)return fail('Ya existe un perfil en esta sucursal. Gestione su estado en Repartidores.');
  const [old]=await q(c,'SELECT id,estado FROM repartidor_invitaciones WHERE empresa_id=? AND sucursal_id=? AND usuario_id=? FOR UPDATE',[...scope(x),uid]);
  if(old&&old.estado!=='RECHAZADA')return fail('Ya existe una solicitud para esta sucursal');
  if(old)await c.execute("UPDATE repartidor_invitaciones SET estado='PENDIENTE',solicitante_id=?,telefono=?,transporte=?,placa=?,creado_en=UTC_TIMESTAMP(6) WHERE id=?",[x.usuarioId,d.telefono,d.transporte,d.placa||null,String(old.id)]);
  else await c.execute('INSERT INTO repartidor_invitaciones(empresa_id,sucursal_id,usuario_id,solicitante_id,telefono,transporte,placa) VALUES(?,?,?,?,?,?,?)',[...scope(x),uid,x.usuarioId,d.telefono,d.transporte,d.placa||null]);
  await audit(c,x,'SOLICITAR','repartidor_invitaciones',uid,null,{sucursal:x.sucursalId});
 });res.status(201).json({ok:true});
});
repartidorMultiempresa.get('/invitaciones',async(req,res)=>res.json({ok:true,data:await rows("SELECT i.id,e.nombre empresa,s.nombre sucursal FROM repartidor_invitaciones i JOIN empresas e ON e.id=i.empresa_id AND e.activo=1 JOIN sucursales s ON s.empresa_id=i.empresa_id AND s.id=i.sucursal_id AND s.activo=1 WHERE i.usuario_id=? AND i.estado='PENDIENTE' ORDER BY i.id DESC",[req.usuarioId!])}));
repartidorMultiempresa.post('/invitaciones/:id',async(req,res)=>{
 const uid=req.usuarioId!,iid=id.parse(req.params.id),d=z.object({aceptar:z.boolean()}).strict().parse(req.body);
 const [candidate]=await rows("SELECT * FROM repartidor_invitaciones WHERE id=? AND usuario_id=? AND estado='PENDIENTE'",[iid,uid]);if(!candidate)return fail('Solicitud no disponible',404);
 const x=d.aceptar?await context(String(candidate.solicitante_id),String(candidate.empresa_id),String(candidate.sucursal_id)):null;
 if(x&&!permissions.every(p=>x.permisos.has(p)))return fail('La solicitud ya no está autorizada',403);
 await transaction(async c=>{
  const [i]=await q(c,"SELECT * FROM repartidor_invitaciones WHERE id=? AND usuario_id=? AND estado='PENDIENTE' FOR UPDATE",[iid,uid]);if(!i)return fail('Solicitud no disponible',404);
  if(!d.aceptar){await c.execute("UPDATE repartidor_invitaciones SET estado='RECHAZADA' WHERE id=?",[iid]);return;}
  if(!x||String(i.solicitante_id)!==x.usuarioId)return fail('Solicitud modificada, actualice');
  const [company]=await q(c,'SELECT id FROM empresas WHERE id=? AND activo=1 FOR UPDATE',[x.empresaId]);
  const [branch]=await q(c,'SELECT id FROM sucursales WHERE empresa_id=? AND id=? AND activo=1 FOR UPDATE',scope(x));
  if(!company||!branch)return fail('El restaurante o sucursal ya no está disponible',403);
  const [ident]=await q(c,'SELECT cedula FROM repartidor_identidades WHERE usuario_id=? FOR UPDATE',[uid]);if(!ident)return fail('Identidad no disponible');
  const [member]=await q(c,'SELECT id,activo FROM miembros WHERE empresa_id=? AND usuario_id=? FOR UPDATE',[x.empresaId,uid]);if(member&&!Number(member.activo))return fail('Membresía desactivada; contacte administración');
  if(!member)await limiteLicencia(c,x.empresaId,'usuarios');const mid=member?String(member.id):await insert(c,'INSERT INTO miembros(empresa_id,usuario_id) VALUES(?,?)',[x.empresaId,uid]);
  const rid=await courierRole(c,x);
  await c.execute('INSERT IGNORE INTO miembros_roles(empresa_id,miembro_id,rol_id,sucursal_id) VALUES(?,?,?,?)',[x.empresaId,mid,rid,x.sucursalId]);
  await c.execute('INSERT INTO repartidores_delivery(empresa_id,sucursal_id,miembro_id,cedula,telefono,transporte,placa) VALUES(?,?,?,?,?,?,?)',[...scope(x),mid,String(ident.cedula),String(i.telefono),String(i.transporte),i.placa?String(i.placa):null]);
  await c.execute("UPDATE repartidor_invitaciones SET estado='ACEPTADA' WHERE id=?",[iid]);
  await audit(c,{empresaId:x.empresaId,sucursalId:x.sucursalId,miembroId:mid},'ACEPTAR','repartidor_invitaciones',iid,null,{miembro_id:mid});
 });res.json({ok:true});
});

repartidorMultiempresa.get('/empresas',async(req,res)=>res.json({ok:true,data:await rows(`SELECT DISTINCT CAST(e.id AS CHAR) empresa_id,e.nombre empresa,CAST(s.id AS CHAR) sucursal_id,s.nombre sucursal,COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(cfg.valor,'$.nombre')),''),e.nombre) nombre_comercial,JSON_UNQUOTE(JSON_EXTRACT(cfg.valor,'$.imagen_url')) imagen_url FROM miembros m JOIN empresas e ON e.id=m.empresa_id AND e.activo=1 JOIN repartidores_delivery rd ON rd.empresa_id=m.empresa_id AND rd.miembro_id=m.id AND rd.activo=1 JOIN sucursales s ON s.empresa_id=e.id AND s.id=rd.sucursal_id AND s.activo=1 LEFT JOIN configuraciones cfg ON cfg.empresa_id=e.id AND cfg.sucursal_id=s.id AND cfg.clave='marketplace_b03' JOIN miembros_roles mr ON mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id AND mr.sucursal_id=s.id JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id JOIN permisos pe ON pe.id=rp.permiso_id AND pe.codigo='delivery.repartir' WHERE m.usuario_id=? AND m.activo=1 ORDER BY empresa,sucursal`,[req.usuarioId!])}));

const alertScope=` JOIN miembros m ON m.empresa_id=n.empresa_id AND m.id=d.miembro_id AND m.activo=1
 JOIN empresas e ON e.id=n.empresa_id AND e.activo=1
 JOIN sucursales s ON s.empresa_id=e.id AND s.id=n.sucursal_id AND s.activo=1
 JOIN repartidores_delivery rd ON rd.empresa_id=m.empresa_id AND rd.miembro_id=m.id AND rd.sucursal_id=s.id AND rd.activo=1
 WHERE m.usuario_id=? AND n.tipo IN ('PEDIDO_WEB_REPARTIDOR','PEDIDO_WEB_REPARTIDOR_LISTO')
 AND EXISTS(SELECT 1 FROM miembros_roles mr JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id JOIN permisos pe ON pe.id=rp.permiso_id AND pe.codigo='delivery.repartir' WHERE mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id AND mr.sucursal_id=s.id)
 AND EXISTS(SELECT 1 FROM miembros_roles mr JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id JOIN permisos pe ON pe.id=rp.permiso_id AND pe.codigo='notificaciones.leer' WHERE mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id AND mr.sucursal_id=s.id)`;
repartidorMultiempresa.get('/notificaciones',async(req,res)=>res.json({ok:true,data:await rows(`SELECT n.id,n.tipo,CONCAT(e.nombre,' · ',s.nombre,' · ',n.mensaje) mensaje,n.creado_en,d.leida_en FROM notificaciones n JOIN notificaciones_destinatarios d ON d.empresa_id=n.empresa_id AND d.notificacion_id=n.id${alertScope} ORDER BY n.id DESC LIMIT 200`,[req.usuarioId!])}));
repartidorMultiempresa.post('/notificaciones/:id/leer',async(req,res)=>{
 const nid=id.parse(req.params.id);await transaction(async c=>{
  await c.execute(`UPDATE notificaciones_destinatarios d JOIN notificaciones n ON n.empresa_id=d.empresa_id AND n.id=d.notificacion_id${alertScope.replace(' WHERE m.usuario_id',' SET d.leida_en=COALESCE(d.leida_en,UTC_TIMESTAMP(6)) WHERE m.usuario_id')} AND n.id=?`,[req.usuarioId!,nid]);
 });res.json({ok:true});
});
