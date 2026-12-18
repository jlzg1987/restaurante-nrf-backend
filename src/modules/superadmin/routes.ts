import {soporteAdmin,auditoriaConsulta} from './soporte';
import {dashboardComercial} from './dashboard-comercial';
import {facturacionAdmin} from './facturacion';
import {saasPayphoneAdmin} from './payphone-saas';
import {crearSucursalConBodega} from '../administracion/sucursal-alta';
import {licenciaDetalle} from './licencia-detalle';
import { Router, type Request } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { rows, transaction, insert } from '../../database/pool';
import { HttpError } from '../../shared/errors';
import { permissions } from '../administracion/permissions';
import { planesSaas } from './planes';
import { suscripcionesSaas } from './suscripciones';

export const superadmin = Router();
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const dummy = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);
const email = z.string().trim().email().max(254).transform(s => s.toLowerCase());
const password = z.string().min(12).refine(s => Buffer.byteLength(s) <= 72, 'Máximo 72 bytes');
const identifier = z.string().regex(/^[1-9]\d{0,19}$/);
const name = z.string().trim().min(2).max(160);
const companyFields = z.object({ nombre: name, ruc: z.string().trim().regex(/^(?:\d{13})?$/).default('') });
const createBody = companyFields.extend({ sucursal: name, direccion: z.string().trim().max(500).default(''), adminNombre: name, email, password });
function bearer(req: Request) {
  const t = req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!t) throw new HttpError(401, 'Sesión de Superadministración requerida');
  return hash(t);
}
async function audit(c: PoolConnection, actor: string, action: string, empresa: string | null, detail: object) {
  await c.execute('INSERT INTO saas_auditoria(administrador_id,empresa_id,accion,detalle) VALUES(?,?,?,?)', [actor, empresa, action, JSON.stringify(detail)]);
}
function slugBase(s: string) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,75) || 'restaurante'; }
const companySelect = `SELECT CAST(e.id AS CHAR) id,e.nombre,e.ruc,e.slug,e.activo,e.es_demo,
 (SELECT COUNT(*) FROM sucursales s WHERE s.empresa_id=e.id) sucursales,
 (SELECT COUNT(*) FROM miembros m WHERE m.empresa_id=e.id AND m.activo=1) miembros
 FROM empresas e`;
superadmin.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
superadmin.post('/login', rateLimit({windowMs:15*60*1000,limit:15,standardHeaders:true,legacyHeaders:false,message:{ok:false,error:'Demasiados intentos. Intente más tarde.'}}), async(req,res)=>{
  const b = z.object({email,password:z.string().min(1).max(72)}).parse(req.body);
  const [u] = await rows('SELECT CAST(id AS CHAR) id,nombre,email,password_hash,activo FROM saas_administradores WHERE email=?',[b.email]);
  const valid = await bcrypt.compare(b.password,u ? String(u.password_hash) : dummy);
  if (!u || !Number(u.activo) || !valid || Buffer.byteLength(b.password)>72) throw new HttpError(401,'Credenciales inválidas');
  const t = randomBytes(32).toString('hex');
  await transaction(async c=>{
    await c.execute('DELETE FROM saas_sesiones WHERE expira_en<=UTC_TIMESTAMP(6)');
    await c.execute('INSERT INTO saas_sesiones(token_hash,administrador_id,expira_en) VALUES(?,?,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR)',[hash(t),String(u.id)]);
    await audit(c,String(u.id),'sesion.login',null,{});
  });
  res.json({ok:true,token:t,usuario:{id:String(u.id),nombre:u.nombre,email:u.email}});
});
superadmin.use(async(req,res,next)=>{
  const digest = bearer(req);
  const [u] = await rows(`SELECT CAST(a.id AS CHAR) id,a.nombre,a.email FROM saas_sesiones s JOIN saas_administradores a ON a.id=s.administrador_id AND a.activo=1 WHERE s.token_hash=? AND s.expira_en>UTC_TIMESTAMP(6)`,[digest]);
  if(!u) throw new HttpError(401,'Sesión inválida o expirada');
  res.locals.actor=String(u.id);res.locals.usuario=u;res.locals.digest=digest;next();
});
superadmin.use('/soporte',soporteAdmin);
superadmin.use('/auditoria-consulta',auditoriaConsulta);
superadmin.use('/dashboard-comercial',dashboardComercial);
superadmin.use('/facturacion',facturacionAdmin);
superadmin.use('/payphone',saasPayphoneAdmin);
superadmin.use('/planes', planesSaas);
superadmin.use('/suscripciones', suscripcionesSaas);
superadmin.get('/me',(_req,res)=>res.json({ok:true,usuario:res.locals.usuario}));
superadmin.post('/logout',async(_req,res)=>{
  await transaction(async c=>{await c.execute('DELETE FROM saas_sesiones WHERE token_hash=?',[res.locals.digest]);await audit(c,res.locals.actor,'sesion.logout',null,{});});
  res.json({ok:true});
});
superadmin.get('/resumen',async(_req,res)=>{
  const [data]=await rows(`SELECT COUNT(*) empresas,COALESCE(SUM(activo=1),0) activas,COALESCE(SUM(activo=0),0) inactivas,(SELECT COUNT(*) FROM sucursales) sucursales,(SELECT COUNT(*) FROM miembros WHERE activo=1) miembros FROM empresas`);
  res.json({ok:true,data});
});
superadmin.get('/empresas/:id/licencia',async(req,res)=>{res.json({ok:true,data:await licenciaDetalle(identifier.parse(req.params.id))});});
superadmin.get('/empresas',async(req,res)=>{
  const b=z.object({q:z.string().trim().max(160).default(''),estado:z.enum(['todas','activas','inactivas','demo']).default('todas'),pagina:z.coerce.number().int().min(1).max(100000).default(1)}).parse(req.query);
  const term='%'+b.q.replace(/[!%_]/g,s=>'!'+s)+'%';
  const where=` WHERE (e.nombre LIKE ? ESCAPE '!' OR e.ruc LIKE ? ESCAPE '!' OR e.slug LIKE ? ESCAPE '!')${b.estado==='activas'?' AND e.activo=1':b.estado==='inactivas'?' AND e.activo=0':b.estado==='demo'?' AND e.es_demo=1':''}`;
  const params=[term,term,term];
  const [count]=await rows('SELECT COUNT(*) total FROM empresas e'+where,params);
  const data=await rows(companySelect+where+' ORDER BY e.id DESC LIMIT 20 OFFSET ?',[...params,(b.pagina-1)*20]);
  res.json({ok:true,data,total:Number(count?.total??0),pagina:b.pagina});
});
superadmin.get('/empresas/:id',async(req,res)=>{
  const id=identifier.parse(req.params.id);
  const [data]=await rows(companySelect+' WHERE e.id=?',[id]);
  if(!data) throw new HttpError(404,'Empresa no encontrada');
  const sucursales=await rows('SELECT CAST(id AS CHAR) id,nombre,direccion,activo FROM sucursales WHERE empresa_id=? ORDER BY id',[id]);
  res.json({ok:true,data,sucursales});
});
superadmin.post('/empresas',async(req,res)=>{
  const b=createBody.parse(req.body);const passwordHash=await bcrypt.hash(b.password,12);
  const data=await transaction(async c=>{
    const [existing]=await c.execute<RowDataPacket[]>('SELECT id FROM usuarios WHERE email=? LIMIT 1',[b.email]);
    if(existing.length) throw new HttpError(409,'El correo ya está registrado. No se vinculan usuarios existentes automáticamente.');
    const slug=slugBase(b.nombre)+'-'+randomBytes(5).toString('hex');
    const e=await insert(c,'INSERT INTO empresas(nombre,ruc,slug) VALUES(?,?,?)',[b.nombre,b.ruc||null,slug]);
    const {sucursalId:s,bodegaId}=await crearSucursalConBodega(c,e,b.sucursal,b.direccion||null);
    const u=await insert(c,'INSERT INTO usuarios(nombre,email,password_hash) VALUES(?,?,?)',[b.adminNombre,b.email,passwordHash]);
    const m=await insert(c,'INSERT INTO miembros(empresa_id,usuario_id) VALUES(?,?)',[e,u]);
    const r=await insert(c,'INSERT INTO roles(empresa_id,nombre,descripcion) VALUES(?,?,?)',[e,'Administrador','Rol inicial creado por Superadministración']);
    for(const p of permissions){await c.execute('INSERT INTO permisos(codigo) VALUES(?) ON DUPLICATE KEY UPDATE codigo=codigo',[p]);await c.execute('INSERT INTO roles_permisos(empresa_id,rol_id,permiso_id) SELECT ?,?,id FROM permisos WHERE codigo=?',[e,r,p]);}
    await c.execute('INSERT INTO miembros_roles(empresa_id,miembro_id,rol_id,sucursal_id) VALUES(?,?,?,?)',[e,m,r,s]);
    await audit(c,res.locals.actor,'empresa.crear',e,{nombre:b.nombre,sucursal:s,bodegaId,usuario:u});
    return {id:e,sucursalId:s,usuarioId:u};
  });res.status(201).json({ok:true,data});
});
superadmin.patch('/empresas/:id',async(req,res)=>{
  const id=identifier.parse(req.params.id);const b=companyFields.parse(req.body);
  await transaction(async c=>{
    const [found]=await c.execute<RowDataPacket[]>('SELECT nombre,ruc FROM empresas WHERE id=? FOR UPDATE',[id]);if(!found[0])throw new HttpError(404,'Empresa no encontrada');
    await c.execute('UPDATE empresas SET nombre=?,ruc=? WHERE id=?',[b.nombre,b.ruc||null,id]);
    await audit(c,res.locals.actor,'empresa.editar',id,{anterior:found[0],nuevo:b});
  });res.json({ok:true});
});
// Demo is an entitlement override, not a subscription or a change of status.
superadmin.patch('/empresas/:id/demo',async(req,res)=>{
  const id=identifier.parse(req.params.id);const b=z.object({es_demo:z.boolean(),motivo:z.string().trim().min(5).max(500)}).strict().parse(req.body);
  await transaction(async c=>{
    const [found]=await c.execute<RowDataPacket[]>('SELECT es_demo FROM empresas WHERE id=? FOR UPDATE',[id]);
    if(!found[0])throw new HttpError(404,'Empresa no encontrada');
    if(Boolean(Number(found[0].es_demo))===b.es_demo)return;
    if(b.es_demo){
      const [p]=await c.execute<RowDataPacket[]>(`SELECT client_tx FROM saas_payphone_pagos WHERE empresa_id=? AND ((estado='PENDIENTE' AND (vence>UTC_TIMESTAMP(6) OR callback_id IS NOT NULL)) OR estado IN ('CONFIRMADO','REVISION')) LIMIT 1 FOR UPDATE`,[id]);
      if(p.length)throw new HttpError(409,'Concilie los pagos SaaS pendientes antes de activar el modo demo.');
    }
    await c.execute('UPDATE empresas SET es_demo=? WHERE id=?',[b.es_demo?1:0,id]);
    await audit(c,res.locals.actor,b.es_demo?'empresa.demo.activar':'empresa.demo.desactivar',id,{motivo:b.motivo,anterior:Number(found[0].es_demo),nuevo:b.es_demo});
  });res.json({ok:true});
});
superadmin.patch('/empresas/:id/estado',async(req,res)=>{
  const id=identifier.parse(req.params.id);const b=z.object({activo:z.boolean(),motivo:z.string().trim().min(5).max(500)}).parse(req.body);
  await transaction(async c=>{
    const [found]=await c.execute<RowDataPacket[]>('SELECT activo,es_demo FROM empresas WHERE id=? FOR UPDATE',[id]);if(!found[0])throw new HttpError(404,'Empresa no encontrada');
    if(Boolean(Number(found[0].activo))===b.activo)return;
    // Keep the commercial guard; demo suspension freezes access without deleting history.
    if(!b.activo&&!Number(found[0].es_demo)){
      const [activity]=await c.execute<RowDataPacket[]>(`SELECT (EXISTS(SELECT 1 FROM pedidos WHERE empresa_id=?) OR EXISTS(SELECT 1 FROM sesiones_consumo WHERE empresa_id=?) OR EXISTS(SELECT 1 FROM reservas WHERE empresa_id=?) OR EXISTS(SELECT 1 FROM turnos_caja WHERE empresa_id=?) OR EXISTS(SELECT 1 FROM pedidos_web_marketplace WHERE empresa_id=?) OR EXISTS(SELECT 1 FROM reservas_payphone WHERE empresa_id=?)) ocupada`,[id,id,id,id,id,id]);
      if(Number(activity[0]?.ocupada))throw new HttpError(409,'Empresa con historial operativo. La suspensión de empresas en operación requiere el control de licencias y cierre seguro de operaciones.');
    }
    await c.execute('UPDATE empresas SET activo=? WHERE id=?',[b.activo?1:0,id]);
    await audit(c,res.locals.actor,b.activo?'empresa.activar':'empresa.suspender',id,{motivo:b.motivo,anterior:Number(found[0].activo),nuevo:b.activo});
  });res.json({ok:true});
});
superadmin.get('/auditoria',async(_req,res)=>{
  const data=await rows(`SELECT CAST(a.id AS CHAR) id,a.empresa_id,a.accion,a.detalle,a.creado_en,u.nombre administrador FROM saas_auditoria a JOIN saas_administradores u ON u.id=a.administrador_id ORDER BY a.id DESC LIMIT 100`);res.json({ok:true,data});
});
