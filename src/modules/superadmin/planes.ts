import { Router } from 'express';
import { z } from 'zod';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { rows, transaction, insert } from '../../database/pool';
import { HttpError } from '../../shared/errors';

// Commercial keys are stable identifiers, NOT operational RBAC permissions.
export const catalogo = [
 {codigo:'operacion',nombre:'Mesas, pedidos, caja y cocina'},
 {codigo:'qr',nombre:'Menú y autoservicio QR'},
 {codigo:'inventario',nombre:'Inventario y bodega'},
 {codigo:'compras',nombre:'Compras y proveedores'},
 {codigo:'reservas',nombre:'Reservas y agenda'},
 {codigo:'delivery',nombre:'Delivery y retiro'},
 {codigo:'marketplace',nombre:'Marketplace y pedidos web'},
 {codigo:'sri',nombre:'Facturación electrónica / Motor SRI'},
 {codigo:'fidelizacion',nombre:'Promociones, clientes y fidelización'},
 {codigo:'finanzas',nombre:'Finanzas y reportes'},
] as const;
const codes = new Set<string>(catalogo.map(m=>m.codigo));
const amount = z.string().regex(/^\d{1,10}\.\d{2}$/,'Importe con dos decimales').nullable();
const limit = z.number().int().min(1).max(1000000).nullable();
const base = z.object({
 nombre:z.string().trim().min(2).max(100),descripcion:z.string().trim().max(1000),
 precio_mensual:amount,precio_anual:amount,max_sucursales:limit,max_usuarios:limit,max_mesas:limit,
 dias_prueba:z.number().int().min(0).max(365),activo:z.boolean(),visible:z.boolean(),
 modulos:z.array(z.string().refine(v=>codes.has(v),'Módulo desconocido')).min(1).max(catalogo.length)
}).strict();
const valid = (v:z.infer<typeof base>,ctx:z.RefinementCtx)=>{
 if(v.precio_mensual===null&&v.precio_anual===null)ctx.addIssue({code:'custom',path:['precio_mensual'],message:'Define al menos una periodicidad'});
 if(v.visible&&!v.activo)ctx.addIssue({code:'custom',path:['visible'],message:'Un plan inactivo no puede ser visible'});
 if(new Set(v.modulos).size!==v.modulos.length)ctx.addIssue({code:'custom',path:['modulos'],message:'Módulos duplicados'});
};
const createSchema=base.extend({codigo:z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/,"Código: 2 a 40 caracteres, letras, números, guiones o guiones bajos")}).superRefine(valid);
const editSchema=base.extend({revision:z.number().int().min(1).max(4294967294)}).superRefine(valid);
const idSchema=z.string().regex(/^[1-9]\d{0,19}$/);
const fields='CAST(id AS CHAR) id,codigo,nombre,descripcion,moneda,precio_mensual,precio_anual,max_sucursales,max_usuarios,max_mesas,dias_prueba,activo,visible,revision,creado_en,actualizado_en';
function values(b:z.infer<typeof base>){return [b.nombre,b.descripcion,b.precio_mensual,b.precio_anual,b.max_sucursales,b.max_usuarios,b.max_mesas,b.dias_prueba,b.activo?1:0,b.visible?1:0];}
async function modules(c:PoolConnection,id:string,modulos:string[]){
 await c.execute('DELETE FROM saas_plan_modulos WHERE plan_id=?',[id]);
 for(const m of modulos)await c.execute('INSERT INTO saas_plan_modulos(plan_id,modulo) VALUES(?,?)',[id,m]);
}
async function audit(c:PoolConnection,actor:string,accion:string,detalle:object){await c.execute('INSERT INTO saas_auditoria(administrador_id,empresa_id,accion,detalle) VALUES(?,NULL,?,?)',[actor,accion,JSON.stringify(detalle)]);}
// Mounted AFTER the independent platform session middleware in routes.ts.
export const planesSaas=Router();
planesSaas.get('/',async(req,res)=>{
 const q=z.object({q:z.string().trim().max(100).default(''),estado:z.enum(['todas','activas','inactivas']).default('todas'),pagina:z.coerce.number().int().min(1).max(100000).default(1)}).parse(req.query);
 const term='%'+q.q.replace(/[!%_]/g,s=>'!'+s)+'%';
 const where=` WHERE (nombre LIKE ? ESCAPE '!' OR codigo LIKE ? ESCAPE '!')${q.estado==='activas'?' AND activo=1':q.estado==='inactivas'?' AND activo=0':''}`;
 const data=await transaction(async c=>{
  const [count]=await c.execute<RowDataPacket[]>('SELECT COUNT(*) total FROM saas_planes'+where,[term,term]);
  const [plans]=await c.execute<RowDataPacket[]>(`SELECT ${fields},(SELECT GROUP_CONCAT(modulo ORDER BY modulo SEPARATOR ',') FROM saas_plan_modulos WHERE plan_id=saas_planes.id) modulos FROM saas_planes${where} ORDER BY id DESC LIMIT 20 OFFSET ?`,[term,term,(q.pagina-1)*20]);
  return {data:plans.map(p=>({...p,modulos:p.modulos?String(p.modulos).split(','):[]})),total:Number(count[0]?.total??0)};
 });
 res.json({ok:true,...data,pagina:q.pagina,catalogo});
});
planesSaas.post('/',async(req,res)=>{
 const b=createSchema.parse(req.body);
 const id=await transaction(async c=>{
  const id=await insert(c,'INSERT INTO saas_planes(codigo,nombre,descripcion,precio_mensual,precio_anual,max_sucursales,max_usuarios,max_mesas,dias_prueba,activo,visible) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[b.codigo,...values(b)]);
  await modules(c,id,b.modulos);await audit(c,res.locals.actor,'plan.crear',{id,nuevo:b});return id;
 });res.status(201).json({ok:true,data:{id}});
});
planesSaas.patch('/:id',async(req,res)=>{
 const id=idSchema.parse(req.params.id),b=editSchema.parse(req.body);
 await transaction(async c=>{
  const [found]=await c.execute<RowDataPacket[]>(`SELECT ${fields} FROM saas_planes WHERE id=? FOR UPDATE`,[id]);const old=found[0];
  if(!old)throw new HttpError(404,'Plan no encontrado');
  if(Number(old.revision)!==b.revision)throw new HttpError(409,'El plan cambió. Cierra el modal, actualiza y vuelve a editar.');
  const [previous]=await c.execute<RowDataPacket[]>('SELECT modulo FROM saas_plan_modulos WHERE plan_id=? ORDER BY modulo',[id]);
  await c.execute('UPDATE saas_planes SET nombre=?,descripcion=?,precio_mensual=?,precio_anual=?,max_sucursales=?,max_usuarios=?,max_mesas=?,dias_prueba=?,activo=?,visible=?,revision=revision+1 WHERE id=?',[...values(b),id]);
  await modules(c,id,b.modulos);await audit(c,res.locals.actor,'plan.editar',{id,anterior:{...old,modulos:previous.map(m=>m.modulo)},nuevo:b});
 });res.json({ok:true});
});
