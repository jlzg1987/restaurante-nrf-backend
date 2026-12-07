import {comercial} from './comercial';
import {indicadores} from './indicadores';
import { RowDataPacket } from 'mysql2/promise';
import { Router } from 'express';
import { z } from 'zod';
import { randomBytes,createHash } from 'node:crypto';
import { authenticate,tenant,requirePermission,id } from '../../middlewares/auth';
import { rows,transaction,insert } from '../../database/pool';
import { audit } from '../auditoria/service';
import { HttpError } from '../../shared/errors';
import { catalogos } from './catalogos';
import { caja } from './caja';
import { sri } from './sri';
import { agenda } from './reservas-delivery';
import { abasto } from './abasto';
import { qrAdmin } from './qr';
import { servicio } from './servicio';
export const operacion=Router(); operacion.use(authenticate,tenant);
operacion.use('/servicio',servicio);
operacion.use('/comercial',comercial);
operacion.use('/indicadores',indicadores);
operacion.use('/caja',caja);
operacion.use('/qr',qrAdmin);
operacion.use('/abasto',abasto);
operacion.use('/sri',sri);
operacion.use('/agenda',agenda);
function validator(t:string): z.ZodTypeAny {
 if(t.startsWith('id:')) return id;
 if(t.startsWith('enum:')) return z.string().refine(v=>t.slice(5).split(',').includes(v));
 switch(t){case 'n':return z.string().trim().min(1).max(160);case 'short':return z.string().trim().min(1).max(50);case 'unit':return z.string().trim().min(1).max(20);case 'shortopt':return z.string().max(30).nullable().optional();case 'email':return z.string().email().max(254).nullable().optional();case 's':return z.string().max(2000).nullable().optional();case 'money':return z.string().regex(/^\d{1,10}(\.\d{1,4})?$/);case 'int':return z.number().int().min(1).max(65535);case 'bool':return z.boolean();case 'date':return z.string().regex(/^\d{4}-\d{2}-\d{2}$/);default:throw new Error('Tipo desconocido');}
}
for(const c of catalogos){
 const scope=c.scope==='sucursal'; const where='empresa_id=?'+(scope?' AND sucursal_id=?':'');
 operacion.get('/'+c.key,requirePermission(c.key+'.leer'),async(req,res)=>{const x=req.ctx!;res.json({ok:true,data:await rows(`SELECT ${c.columns.join(',')} FROM ${c.key} WHERE ${where} ORDER BY id DESC LIMIT 200`,scope?[x.empresaId,x.sucursalId]:[x.empresaId])});});
 if(!c.fields.length)continue;
 const shape:Record<string,z.ZodTypeAny>={};for(const field of c.fields)shape[field.key]=validator(field.type);
 operacion.post('/'+c.key,requirePermission(c.key+'.crear'),async(req,res)=>{const x=req.ctx!;const data=z.object(shape).strict().parse(req.body);const values:(string|number|null)[]=[x.empresaId];const keys=['empresa_id'];if(scope){keys.push('sucursal_id');values.push(x.sucursalId);}for(const field of c.fields){keys.push(field.key);const v=data[field.key];values.push(typeof v==='boolean'?Number(v):v??null);}
 if(c.key==='mesas'){keys.push('estado','qr_token_hash');values.push('DISPONIBLE',createHash('sha256').update(randomBytes(32)).digest('hex'));}
 const newId=await transaction(async conn=>{const rid=await insert(conn,`INSERT INTO ${c.key} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`,values);await audit(conn,x,'CREAR',c.key,rid,null,data);return rid;});res.status(201).json({ok:true,id:newId});});
 operacion.put('/'+c.key+'/:id',requirePermission(c.key+'.editar'),async(req,res)=>{
  const x=req.ctx!, rid=id.parse(req.params.id), data=z.object(shape).strict().parse(req.body);
  const args=scope?[x.empresaId,x.sucursalId,rid]:[x.empresaId,rid];
  const keys=c.fields.map(f=>f.key);const vals=keys.map(k=>{const v=data[k];return typeof v==='boolean'?Number(v):v??null;});
  await transaction(async conn=>{const [before]=await conn.execute<RowDataPacket[]>(`SELECT ${c.columns.join(',')} FROM ${c.key} WHERE ${where} AND id=? FOR UPDATE`,args);
   if(!before.length)throw new HttpError(404,'Registro no encontrado');
   if(c.key==='insumos' && String(before[0]!.unidad_id)!==String(data.unidad_id))throw new HttpError(409,'La unidad base no puede cambiarse; cree otro insumo');
   if(c.key==='unidades_medida' && before[0]!.dimension!==data.dimension)throw new HttpError(409,'La dimensión no puede cambiarse; cree otra unidad');
   if(c.key==='mesas' && before[0]!.estado!=='DISPONIBLE' && before[0]!.estado!=='INACTIVA')throw new HttpError(409,'No se puede editar una mesa en servicio');
   await conn.execute(`UPDATE ${c.key} SET ${keys.map(k=>k+'=?').join(',')} WHERE ${where} AND id=?`,[...vals,...args]);
   await audit(conn,x,'EDITAR',c.key,rid,before[0],data);
  });res.json({ok:true,id:rid});
 });
}

operacion.get('/dashboard',requirePermission('dashboard.leer'),async(req,res)=>{const x=req.ctx!;const data=await rows(`SELECT (SELECT COUNT(*) FROM mesas WHERE empresa_id=? AND sucursal_id=?) mesas,(SELECT COUNT(*) FROM pedidos WHERE empresa_id=? AND sucursal_id=?) pedidos,(SELECT COUNT(*) FROM reservas WHERE empresa_id=? AND sucursal_id=?) reservas,(SELECT COUNT(*) FROM cuentas WHERE empresa_id=? AND sucursal_id=? AND estado='ABIERTA') cuentas_abiertas`,Array.from({length:4},()=>[x.empresaId,x.sucursalId]).flat());res.json({ok:true,data:data[0]});});

// Composición del menú diario. No modifica existencias de inventario.
const menuBody=z.object({plato_id:id,estacion_id:id.nullable(),precio:z.string().regex(/^\d{1,10}(\.\d{1,4})?$/),disponible:z.boolean()}).strict();
operacion.get('/menus_diarios/:menuId/platos',requirePermission('menus_diarios.leer'),async(req,res)=>{
 const x=req.ctx!, menu=id.parse(req.params.menuId);
 const found=await rows('SELECT id FROM menus_diarios WHERE empresa_id=? AND sucursal_id=? AND id=?',[x.empresaId,x.sucursalId,menu]);if(!found.length)throw new HttpError(404,'Menú no encontrado');
 res.json({ok:true,data:await rows(`SELECT mp.id,mp.plato_id,p.nombre,mp.estacion_id,e.nombre estacion,mp.precio,mp.disponible FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id JOIN platos p ON p.empresa_id=mp.empresa_id AND p.id=mp.plato_id LEFT JOIN estaciones e ON e.empresa_id=mp.empresa_id AND e.id=mp.estacion_id WHERE m.empresa_id=? AND m.sucursal_id=? AND m.id=? ORDER BY p.nombre`,[x.empresaId,x.sucursalId,menu])});
});
operacion.post('/menus_diarios/:menuId/platos',requirePermission('menus_diarios.editar'),async(req,res)=>{
 const x=req.ctx!,menu=id.parse(req.params.menuId),d=menuBody.parse(req.body);
 const rid=await transaction(async c=>{
  const [m]=await c.execute<RowDataPacket[]>('SELECT id FROM menus_diarios WHERE empresa_id=? AND sucursal_id=? AND id=? FOR UPDATE',[x.empresaId,x.sucursalId,menu]);if(!m.length)throw new HttpError(404,'Menú no encontrado');
  const [p]=await c.execute<RowDataPacket[]>('SELECT id FROM platos WHERE empresa_id=? AND id=? AND activo=1',[x.empresaId,d.plato_id]);if(!p.length)throw new HttpError(400,'Plato no disponible');
  if(d.estacion_id){const [e]=await c.execute<RowDataPacket[]>('SELECT id FROM estaciones WHERE empresa_id=? AND sucursal_id=? AND id=?',[x.empresaId,x.sucursalId,d.estacion_id]);if(!e.length)throw new HttpError(400,'Estación no válida');}
  const rid=await insert(c,'INSERT INTO menus_platos(empresa_id,menu_id,plato_id,estacion_id,precio,disponible) VALUES(?,?,?,?,?,?)',[x.empresaId,menu,d.plato_id,d.estacion_id,d.precio,Number(d.disponible)]);await audit(c,x,'CREAR','menus_platos',rid,null,d);return rid;
 });res.status(201).json({ok:true,id:rid});
});
operacion.patch('/menus_diarios/:menuId/platos/:id',requirePermission('menus_diarios.editar'),async(req,res)=>{
 const x=req.ctx!,menu=id.parse(req.params.menuId),rid=id.parse(req.params.id),d=menuBody.omit({plato_id:true}).partial().strict().refine(v=>Object.keys(v).length>0).parse(req.body);
 await transaction(async c=>{
  const [r]=await c.execute<RowDataPacket[]>('SELECT mp.* FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id WHERE m.empresa_id=? AND m.sucursal_id=? AND m.id=? AND mp.id=? FOR UPDATE',[x.empresaId,x.sucursalId,menu,rid]);if(!r.length)throw new HttpError(404,'Plato del menú no encontrado');
  if(d.estacion_id){const [e]=await c.execute<RowDataPacket[]>('SELECT id FROM estaciones WHERE empresa_id=? AND sucursal_id=? AND id=?',[x.empresaId,x.sucursalId,d.estacion_id]);if(!e.length)throw new HttpError(400,'Estación no válida');}
  const keys=Object.keys(d) as (keyof typeof d)[];await c.execute(`UPDATE menus_platos SET ${keys.map(k=>k+'=?').join(',')} WHERE empresa_id=? AND menu_id=? AND id=?`,[...keys.map(k=>typeof d[k]==='boolean'?Number(d[k]):d[k]??null),x.empresaId,menu,rid]);await audit(c,x,'EDITAR','menus_platos',rid,r[0],d);
 });res.json({ok:true,id:rid});
});
