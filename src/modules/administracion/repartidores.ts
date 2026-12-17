import {limiteLicencia} from '../superadmin/licencias';
import {Router} from 'express';
import {z} from 'zod';
import bcrypt from 'bcryptjs';
import type {PoolConnection} from 'mysql2/promise';
import {Context,id,requirePermission} from '../../middlewares/auth';
import {rows,insert} from '../../database/pool';
import {audit} from '../auditoria/service';
import {transaction,q,scope,fail} from './caja';

// An operational permission is necessary, but never sufficient, to be a courier.
const eligible=` FROM miembros m JOIN usuarios u ON u.id=m.usuario_id AND u.activo=1 JOIN miembros_roles mr ON mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id JOIN permisos pe ON pe.id=rp.permiso_id AND pe.codigo='delivery.repartir'`;
const profileJoin=` JOIN repartidores_delivery rd ON rd.empresa_id=m.empresa_id AND rd.sucursal_id=mr.sucursal_id AND rd.miembro_id=m.id AND rd.activo=1`;
const scoped=` WHERE m.empresa_id=? AND mr.sucursal_id=? AND m.activo=1`;
export async function repartidorActivo(x:Context,mid:string,c?:PoolConnection){
 const sql='SELECT DISTINCT m.id'+eligible+profileJoin+scoped+' AND m.id=? LIMIT 1';
 const args=[...scope(x),mid];
 return !!(c?await q(c,sql,args):await rows(sql,args)).length;
}
export async function exigirRepartidor(c:PoolConnection,x:Context,mid:string){
 // Serialize assignment with profile activation/deactivation.
 const [profile]=await q(c,'SELECT activo FROM repartidores_delivery WHERE empresa_id=? AND sucursal_id=? AND miembro_id=? FOR UPDATE',[...scope(x),mid]);
 if(!profile||!Number(profile.activo)||!await repartidorActivo(x,mid,c))return fail('Repartidor no registrado, inactivo o sin permiso de reparto',403);
}
export async function courierRole(c:PoolConnection,x:Context){
   const roleName='Repartidor NRF';
   let [role]=await q(c,'SELECT id FROM roles WHERE empresa_id=? AND nombre=? FOR UPDATE',[x.empresaId,roleName]);
   let rid:string;
   const codes=['delivery.repartir','notificaciones.leer'];
   if(role){rid=String(role.id);const perms=await q(c,'SELECT p.codigo FROM roles_permisos rp JOIN permisos p ON p.id=rp.permiso_id WHERE rp.empresa_id=? AND rp.rol_id=?',[x.empresaId,rid]);if(perms.length!==codes.length||!codes.every(code=>perms.some(p=>p.codigo===code)))return fail('El rol Repartidor NRF tiene permisos diferentes. Revise Roles y permisos.');}
   else {const perms=await q(c,"SELECT id,codigo FROM permisos WHERE codigo IN ('delivery.repartir','notificaciones.leer')",[]);if(perms.length!==2)return fail('Faltan permisos de reparto en la base de datos');rid=await insert(c,'INSERT INTO roles(empresa_id,nombre,descripcion) VALUES(?,?,?)',[x.empresaId,roleName,'Perfil operativo de reparto web']);for(const perm of perms)await c.execute('INSERT INTO roles_permisos(empresa_id,rol_id,permiso_id) VALUES(?,?,?)',[x.empresaId,rid,String(perm.id)]);await audit(c,x,'CREAR','roles',rid,null,{nombre:roleName,permisos:codes});}
return rid;
}
export const repartidores=Router();
repartidores.get('/',requirePermission('delivery.leer'),async(req,res)=>{const x=req.ctx!;res.json({ok:true,data:await rows('SELECT DISTINCT m.id,u.nombre'+eligible+profileJoin+scoped+' ORDER BY u.nombre,m.id',scope(x))});});
const manage=[requirePermission('delivery.gestionar'),requirePermission('agenda.configurar'),requirePermission('usuarios.leer')];
const contact=z.object({cedula:z.string().trim().max(30).default(''),telefono:z.string().trim().min(5).max(30),transporte:z.enum(['MOTO','AUTO','BICICLETA','OTRO']),placa:z.string().trim().max(30).default('')});
repartidores.get('/registro',...manage,async(req,res)=>{const x=req.ctx!;const data=await rows(`SELECT rd.miembro_id id,u.nombre,u.email,rd.cedula,rd.telefono,rd.transporte,rd.placa,rd.activo,(m.activo=1 AND u.activo=1 AND EXISTS(SELECT 1 FROM miembros_roles mr JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id JOIN permisos pe ON pe.id=rp.permiso_id AND pe.codigo='delivery.repartir' WHERE mr.empresa_id=rd.empresa_id AND mr.sucursal_id=rd.sucursal_id AND mr.miembro_id=rd.miembro_id)) habilitado FROM repartidores_delivery rd JOIN miembros m ON m.empresa_id=rd.empresa_id AND m.id=rd.miembro_id JOIN usuarios u ON u.id=m.usuario_id WHERE rd.empresa_id=? AND rd.sucursal_id=? ORDER BY u.nombre`,scope(x));const candidatos=await rows('SELECT DISTINCT m.id,u.nombre,u.email'+eligible+scoped+' AND NOT EXISTS(SELECT 1 FROM repartidores_delivery rd WHERE rd.empresa_id=m.empresa_id AND rd.sucursal_id=mr.sucursal_id AND rd.miembro_id=m.id) ORDER BY u.nombre',scope(x));res.json({ok:true,data,candidatos});});
const existing=contact.extend({modo:z.literal('VINCULAR'),miembro_id:id}).strict();
const fresh=contact.extend({modo:z.literal('CREAR'),nombre:z.string().trim().min(1).max(160),email:z.string().trim().email().max(254).transform(v=>v.toLowerCase()),password:z.string().min(12).refine(v=>Buffer.byteLength(v)<=72)}).strict();
repartidores.post('/registro',...manage,requirePermission('roles.asignar'),async(req,res)=>{
 const x=req.ctx!,d=z.discriminatedUnion('modo',[existing,fresh]).parse(req.body);
 if(!x.permisos.has('delivery.repartir'))return fail('No puede delegar el permiso de reparto',403);
 if(d.modo==='CREAR'&&(!x.permisos.has('usuarios.crear')||!x.permisos.has('roles.crear')||!x.permisos.has('notificaciones.leer')))return fail('Sin permisos para crear el usuario de reparto',403);
 if(!/^\d{10}$/.test(d.cedula))return fail('Ingrese una cédula de 10 dígitos',400);
 const hash=d.modo==='CREAR'?await bcrypt.hash(d.password,12):null;
 const mid=await transaction(async c=>{
  let member:string;
  const owners=await q(c,'SELECT usuario_id FROM repartidor_identidades WHERE cedula=? FOR UPDATE',[d.cedula]);
  const legacy=await q(c,'SELECT DISTINCT m.usuario_id FROM repartidores_delivery rd JOIN miembros m ON m.empresa_id=rd.empresa_id AND m.id=rd.miembro_id WHERE TRIM(rd.cedula)=?',[d.cedula]);
  if(d.modo==='CREAR'&&(owners.length||legacy.length))return fail('Cédula ya registrada. Use Solicitar vinculación por cédula.');
  if(d.modo==='CREAR'){
   // Reuse only a role with exactly the two necessary permissions, never an elevated role.
   await q(c,'SELECT id FROM empresas WHERE id=? FOR UPDATE',[x.empresaId]);
   const rid=await courierRole(c,x);
   if((await q(c,'SELECT id FROM usuarios WHERE email=?',[d.email])).length)return fail('El correo ya existe. Vincule un usuario de esta sucursal con permiso de reparto.');
   await limiteLicencia(c,x.empresaId,'usuarios');const uid=await insert(c,'INSERT INTO usuarios(nombre,email,password_hash) VALUES(?,?,?)',[d.nombre,d.email,hash]);member=await insert(c,'INSERT INTO miembros(empresa_id,usuario_id) VALUES(?,?)',[x.empresaId,uid]);await c.execute('INSERT INTO miembros_roles(empresa_id,miembro_id,rol_id,sucursal_id) VALUES(?,?,?,?)',[x.empresaId,member,rid,x.sucursalId]);await audit(c,x,'CREAR','miembros',member,null,{usuarioId:uid,roles:[rid]});
  }else{
   member=d.miembro_id;
   const [m]=await q(c,'SELECT DISTINCT m.id'+eligible+scoped+' AND m.id=? LIMIT 1',[...scope(x),member]);if(!m)return fail('Usuario sin permiso de reparto en esta sucursal',403);
  }
  const [identity]=await q(c,'SELECT usuario_id FROM miembros WHERE empresa_id=? AND id=?',[x.empresaId,member]);
  if(!identity)return fail('Usuario no encontrado',404);
  const uid=String(identity.usuario_id);
  if([...owners,...legacy].some(o=>String(o.usuario_id)!==uid))return fail('La cédula corresponde a otra identidad. Solicite vinculación.');
  const [current]=await q(c,'SELECT cedula FROM repartidor_identidades WHERE usuario_id=? FOR UPDATE',[uid]);
  if(current&&current.cedula!==d.cedula)return fail('La identidad global tiene otra cédula');
  const prior=await q(c,"SELECT DISTINCT TRIM(rd.cedula) cedula FROM repartidores_delivery rd JOIN miembros m ON m.empresa_id=rd.empresa_id AND m.id=rd.miembro_id WHERE m.usuario_id=? AND rd.cedula REGEXP '^[0-9]{10}$'",[uid]);
  if(prior.some(p=>String(p.cedula)!==d.cedula))return fail('Identidad histórica inconsistente; requiere revisión.');
  if(!current)await c.execute('INSERT INTO repartidor_identidades(usuario_id,cedula) VALUES(?,?)',[uid,d.cedula]);
  const [old]=await q(c,'SELECT miembro_id FROM repartidores_delivery WHERE empresa_id=? AND sucursal_id=? AND miembro_id=? FOR UPDATE',[...scope(x),member]);if(old)return fail('Este usuario ya tiene perfil de repartidor');
  await c.execute('INSERT INTO repartidores_delivery(empresa_id,sucursal_id,miembro_id,cedula,telefono,transporte,placa) VALUES(?,?,?,?,?,?,?)',[...scope(x),member,d.cedula||null,d.telefono,d.transporte,d.placa||null]);await audit(c,x,'CREAR','repartidores_delivery',member,null,{transporte:d.transporte,activo:true});return member;
 });res.status(201).json({ok:true,id:mid});
});
repartidores.put('/registro/:id',...manage,requirePermission('roles.asignar'),async(req,res)=>{
 const x=req.ctx!,mid=id.parse(req.params.id),d=contact.extend({activo:z.boolean()}).strict().parse(req.body);
 if(!x.permisos.has('delivery.repartir'))return fail('No puede delegar el permiso de reparto',403);
 await transaction(async c=>{
  const [old]=await q(c,'SELECT activo,transporte,cedula FROM repartidores_delivery WHERE empresa_id=? AND sucursal_id=? AND miembro_id=? FOR UPDATE',[...scope(x),mid]);if(!old)return fail('Repartidor no encontrado',404);if((old.cedula||'')!==d.cedula)return fail('La cédula histórica no se puede cambiar desde este perfil.');
  if(d.activo){const [m]=await q(c,'SELECT DISTINCT m.id'+eligible+scoped+' AND m.id=? LIMIT 1',[...scope(x),mid]);if(!m)return fail('El usuario no tiene acceso de reparto vigente',403);}
  else {const [pending]=await q(c,"SELECT COUNT(*) n FROM entregas e JOIN pedidos p ON p.empresa_id=e.empresa_id AND p.id=e.pedido_id WHERE p.empresa_id=? AND p.sucursal_id=? AND e.repartidor_id=? AND e.estado IN ('PENDIENTE','LISTO','EN_CAMINO')",[...scope(x),mid]);if(Number(pending?.n))return fail('Complete o reasigne las entregas activas antes de desactivar al repartidor');}
  await c.execute('UPDATE repartidores_delivery SET cedula=?,telefono=?,transporte=?,placa=?,activo=? WHERE empresa_id=? AND sucursal_id=? AND miembro_id=?',[d.cedula||null,d.telefono,d.transporte,d.placa||null,d.activo?1:0,...scope(x),mid]);await audit(c,x,'EDITAR','repartidores_delivery',mid,old,{activo:d.activo,transporte:d.transporte});
 });res.json({ok:true});
});
