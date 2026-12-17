import {crearSucursalConBodega} from './sucursal-alta';
import {licenciaDetalle} from '../superadmin/licencia-detalle';
import {licencia,limiteLicencia} from '../superadmin/licencias';
import {usuariosEdicion} from './usuarios-edicion';
import {repartidorActivo} from './repartidores';
import { assignCashbox } from './caja';
import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { RowDataPacket } from 'mysql2/promise';
import { authenticate,tenant,requirePermission,id } from '../../middlewares/auth';
import { rows,transaction,insert } from '../../database/pool';
import { audit } from '../auditoria/service';
import { HttpError } from '../../shared/errors';
export const admin=Router();admin.use(authenticate,tenant);admin.use(usuariosEdicion);
const name=z.string().trim().min(1).max(160);
admin.get('/contexto', async(req,res)=>{const x=req.ctx!;res.json({ok:true,...x,permisos:[...x.permisos],licencia:await licencia(x.empresaId),repartidorActivo:x.permisos.has('delivery.repartir')&&await repartidorActivo(x,x.miembroId)});});
admin.get('/cupos',async(req,res)=>{const x=req.ctx!;const d=await licenciaDetalle(x.empresaId);res.set('Cache-Control','no-store');res.json({ok:true,data:{vigente:d.vigente,plan:d.plan,recursos:d.recursos.filter(r=>x.permisos.has(r.codigo+'.leer')||x.permisos.has('empresa.editar'))}});});
admin.get('/licencia',requirePermission('empresa.editar'),async(req,res)=>{res.set('Cache-Control','no-store');res.json({ok:true,data:await licenciaDetalle(req.ctx!.empresaId)});});
admin.get('/empresa',requirePermission('empresa.leer'),async(req,res)=>{res.json({ok:true,data:(await rows('SELECT * FROM empresas WHERE id=?',[req.ctx!.empresaId]))[0]});});
admin.get('/sucursales',requirePermission('sucursales.leer'),async(req,res)=>{
 const x=req.ctx!;const all=x.permisos.has('empresa.editar')&&x.permisos.has('sucursales.editar');
 res.json({ok:true,data:await rows(all?'SELECT * FROM sucursales WHERE empresa_id=? ORDER BY id':'SELECT * FROM sucursales WHERE empresa_id=? AND id=?',all?[x.empresaId]:[x.empresaId,x.sucursalId])});
});
admin.post('/sucursales',requirePermission('empresa.editar'),requirePermission('sucursales.editar'),requirePermission('sucursales.leer'),async(req,res)=>{
 const x=req.ctx!,d=z.object({nombre:name,direccion:z.string().trim().max(2000).nullable()}).strict().parse(req.body);
 const result=await transaction(async c=>{
  await limiteLicencia(c,x.empresaId,'sucursales');
  const [dupe]=await c.execute<RowDataPacket[]>('SELECT id FROM sucursales WHERE empresa_id=? AND nombre=?',[x.empresaId,d.nombre]);
  if(dupe.length)throw new HttpError(409,'Ya existe una sucursal con ese nombre.');
  const [roles]=await c.execute<RowDataPacket[]>('SELECT DISTINCT rol_id FROM miembros_roles WHERE empresa_id=? AND miembro_id=? AND sucursal_id=?',[x.empresaId,x.miembroId,x.sucursalId]);
  if(!roles.length)throw new HttpError(403,'No tiene roles asignados en esta sucursal.');
  const created=await crearSucursalConBodega(c,x.empresaId,d.nombre,d.direccion);
  // Preserve only the creator's existing branch roles, not other users or roles.
  for(const r of roles)await c.execute('INSERT INTO miembros_roles(empresa_id,miembro_id,rol_id,sucursal_id) VALUES(?,?,?,?)',[x.empresaId,x.miembroId,String(r.rol_id),created.sucursalId]);
  await audit(c,x,'CREAR','sucursales',created.sucursalId,null,{...d,bodega_id:created.bodegaId});
  await audit(c,{...x,sucursalId:created.sucursalId},'CREAR','bodegas',created.bodegaId,null,{nombre:'Bodega principal',automatico:true});
  return created;
 });res.status(201).json({ok:true,data:result});
});
admin.get('/usuarios',requirePermission('usuarios.leer'),async(req,res)=>{
 const x=req.ctx!;
 const result=await rows('SELECT DISTINCT m.id miembro_id,u.id usuario_id,u.nombre,u.email,m.activo,r.id rol_id,r.nombre rol_nombre FROM miembros m JOIN usuarios u ON u.id=m.usuario_id JOIN miembros_roles mr ON mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id LEFT JOIN roles r ON r.empresa_id=mr.empresa_id AND r.id=mr.rol_id WHERE m.empresa_id=? AND mr.sucursal_id=? ORDER BY m.id,r.nombre,r.id',[x.empresaId,x.sucursalId]);
 const members=new Map<string,{miembro_id:unknown;usuario_id:unknown;nombre:unknown;email:unknown;activo:unknown;roles:string[]}>();
 for(const row of result){const {miembro_id,usuario_id,nombre,email,activo,rol_nombre}=row;const key=String(miembro_id);let member=members.get(key);if(!member){member={miembro_id,usuario_id,nombre,email,activo,roles:[]};members.set(key,member);}if(rol_nombre!=null&&!member.roles.includes(String(rol_nombre)))member.roles.push(String(rol_nombre));}
 res.json({ok:true,data:[...members.values()]});
});
admin.get('/roles',requirePermission('roles.leer'),async(req,res)=>{res.json({ok:true,data:await rows('SELECT r.id,r.nombre,r.descripcion,p.codigo FROM roles r LEFT JOIN roles_permisos rp ON rp.empresa_id=r.empresa_id AND rp.rol_id=r.id LEFT JOIN permisos p ON p.id=rp.permiso_id WHERE r.empresa_id=?',[req.ctx!.empresaId])});});
admin.get('/permisos',requirePermission('roles.leer'),async(req,res)=>{res.json({ok:true,data:await rows('SELECT id,codigo,descripcion FROM permisos ORDER BY codigo')});});
admin.post('/usuarios',requirePermission('usuarios.crear'),requirePermission('roles.asignar'),async(req,res)=>{const ctx=req.ctx!;const b=z.object({nombre:name,email:z.string().email().max(254).transform(v=>v.toLowerCase()),password:z.string().min(12).refine(v=>Buffer.byteLength(v)<=72),roles:z.array(id).min(1).max(20),caja_id:id.optional()}).parse(req.body);const hash=await bcrypt.hash(b.password,12);const result=await transaction(async c=>{await limiteLicencia(c,ctx.empresaId,'usuarios');const roleIds=[...new Set(b.roles)];for(const rid of roleIds){const [rr]=await c.execute<RowDataPacket[]>('SELECT r.id,p.codigo FROM roles r LEFT JOIN roles_permisos rp ON rp.empresa_id=r.empresa_id AND rp.rol_id=r.id LEFT JOIN permisos p ON p.id=rp.permiso_id WHERE r.empresa_id=? AND r.id=?',[ctx.empresaId,rid]);if(!rr.length||rr.some(x=>x.codigo&&!ctx.permisos.has(x.codigo)))throw new HttpError(403,'Rol no asignable');}const uid=await insert(c,'INSERT INTO usuarios(nombre,email,password_hash) VALUES(?,?,?)',[b.nombre,b.email,hash]);const mid=await insert(c,'INSERT INTO miembros(empresa_id,usuario_id) VALUES(?,?)',[ctx.empresaId,uid]);for(const rid of roleIds)await c.execute('INSERT INTO miembros_roles(empresa_id,miembro_id,rol_id,sucursal_id) VALUES(?,?,?,?)',[ctx.empresaId,mid,rid,ctx.sucursalId]);if(b.caja_id)await assignCashbox(c,ctx,b.caja_id,mid);await audit(c,ctx,'CREAR','miembros',mid,null,{usuarioId:uid,roles:roleIds});return {usuarioId:uid,miembroId:mid};});res.status(201).json({ok:true,data:result});});
admin.post('/roles',requirePermission('roles.crear'),async(req,res)=>{const ctx=req.ctx!;const b=z.object({nombre:name,descripcion:z.string().max(2000).optional(),permisos:z.array(z.string().max(100)).max(100)}).parse(req.body);const rid=await transaction(async c=>{const rid=await insert(c,'INSERT INTO roles(empresa_id,nombre,descripcion) VALUES(?,?,?)',[ctx.empresaId,b.nombre,b.descripcion??null]);for(const p of new Set(b.permisos)){if(!ctx.permisos.has(p))throw new HttpError(403,'No puede delegar ese permiso');await c.execute('INSERT INTO roles_permisos(empresa_id,rol_id,permiso_id) SELECT ?,?,id FROM permisos WHERE codigo=?',[ctx.empresaId,rid,p]);}await audit(c,ctx,'CREAR','roles',rid,null,b);return rid;});res.status(201).json({ok:true,id:rid});});
// Role changes affect every branch where this role is assigned.
admin.put('/roles/:id',requirePermission('roles.crear'),requirePermission('roles.asignar'),async(req,res)=>{
 const x=req.ctx!,rid=id.parse(req.params.id),b=z.object({nombre:name,descripcion:z.string().max(2000).optional(),permisos:z.array(z.string().max(100)).max(100)}).strict().parse(req.body);
 await transaction(async c=>{
  const [role]=await c.execute<RowDataPacket[]>('SELECT id,nombre,descripcion FROM roles WHERE empresa_id=? AND id=? FOR UPDATE',[x.empresaId,rid]);
  if(!role.length)throw new HttpError(404,'Rol no encontrado');
  const [old]=await c.execute<RowDataPacket[]>('SELECT p.codigo FROM roles_permisos rp JOIN permisos p ON p.id=rp.permiso_id WHERE rp.empresa_id=? AND rp.rol_id=?',[x.empresaId,rid]);
  const codes=[...new Set(b.permisos)];
  if([...old.map(r=>String(r.codigo)),...codes].some(p=>!x.permisos.has(p)))throw new HttpError(403,'No puede modificar permisos fuera de su alcance');
  // Never allow changing an assigned role from a single-branch context.
  const [assigned]=await c.execute<RowDataPacket[]>('SELECT DISTINCT sucursal_id,miembro_id FROM miembros_roles WHERE empresa_id=? AND rol_id=?',[x.empresaId,rid]);
  if(assigned.some(r=>String(r.sucursal_id)!==x.sucursalId||String(r.miembro_id)===x.miembroId))throw new HttpError(403,'No puede editar su propio rol ni roles asignados en otras sucursales');
  await c.execute('UPDATE roles SET nombre=?,descripcion=? WHERE empresa_id=? AND id=?',[b.nombre,b.descripcion??null,x.empresaId,rid]);
  await c.execute('DELETE FROM roles_permisos WHERE empresa_id=? AND rol_id=?',[x.empresaId,rid]);
  for(const code of codes)await c.execute('INSERT INTO roles_permisos(empresa_id,rol_id,permiso_id) SELECT ?,?,id FROM permisos WHERE codigo=?',[x.empresaId,rid,code]);
  await audit(c,x,'EDITAR','roles',rid,{...role[0],permisos:old.map(r=>r.codigo)},b);
 });res.json({ok:true,id:rid});
});
admin.get('/auditoria',requirePermission('auditoria.leer'),async(req,res)=>{res.json({ok:true,data:await rows('SELECT * FROM auditoria WHERE empresa_id=? AND sucursal_id=? ORDER BY id DESC LIMIT 100',[req.ctx!.empresaId,req.ctx!.sucursalId])});});

admin.put('/empresa/:id',requirePermission('empresa.editar'),async(req,res)=>{
 const x=req.ctx!,rid=id.parse(req.params.id),d=z.object({nombre:name,ruc:z.string().trim().max(20).nullable()}).strict().parse(req.body);
 if(rid!==x.empresaId)throw new HttpError(404,'Empresa no encontrada');
 await transaction(async c=>{const [r]=await c.execute<RowDataPacket[]>('SELECT nombre,ruc FROM empresas WHERE id=? FOR UPDATE',[rid]);if(!r.length)throw new HttpError(404,'Empresa no encontrada');await c.execute('UPDATE empresas SET nombre=?,ruc=? WHERE id=?',[d.nombre,d.ruc,rid]);await audit(c,x,'EDITAR','empresas',rid,r[0],d);});res.json({ok:true,id:rid});
});
admin.put('/sucursales/:id',requirePermission('sucursales.editar'),async(req,res)=>{
 const x=req.ctx!,rid=id.parse(req.params.id),d=z.object({nombre:name,direccion:z.string().max(2000).nullable()}).strict().parse(req.body);
 if(rid!==x.sucursalId&&!x.permisos.has('empresa.editar'))throw new HttpError(404,'Sucursal no encontrada');
 await transaction(async c=>{const [r]=await c.execute<RowDataPacket[]>('SELECT nombre,direccion FROM sucursales WHERE empresa_id=? AND id=? FOR UPDATE',[x.empresaId,rid]);if(!r.length)throw new HttpError(404,'Sucursal no encontrada');await c.execute('UPDATE sucursales SET nombre=?,direccion=? WHERE empresa_id=? AND id=?',[d.nombre,d.direccion,x.empresaId,rid]);await audit(c,x,'EDITAR','sucursales',rid,r[0],d);});res.json({ok:true,id:rid});
});
