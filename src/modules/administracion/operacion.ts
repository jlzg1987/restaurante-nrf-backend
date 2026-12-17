import {finanzas} from './finanzas';
import {gastos} from './gastos';
import {licenciaOperacion,limiteLicencia} from '../superadmin/licencias';
import {insumosImportar} from './insumos-importar';
import {unidadesImportar} from './unidades-importar';
import {marketplaceConfig} from './marketplace-config';
import {platoImagenUpload,validatePlatoImage} from './plato-imagenes';
import {vigente,disponible,fechaOperativa,diasMenu} from './menu-vigencia';
import {resumen} from './resumen';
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
import { cocinaAbasto } from './cocina-abasto';
import { qrAdmin } from './qr';
import { servicio } from './servicio';
export const operacion=Router(); operacion.use(authenticate,tenant,licenciaOperacion);
operacion.use('/unidades_medida/importar',unidadesImportar);
operacion.use('/insumos/importar',insumosImportar);
operacion.use('/platos/imagen',platoImagenUpload);
operacion.use('/marketplace/config',marketplaceConfig);
operacion.use('/resumen',resumen);
operacion.use('/servicio',servicio);
operacion.use('/comercial',comercial);
operacion.use('/indicadores',indicadores);
operacion.use('/finanzas',finanzas);
operacion.use('/gastos',gastos);
operacion.use('/caja',caja);
operacion.use('/qr',qrAdmin);
operacion.use('/abasto',abasto);
operacion.use('/cocina-abasto',cocinaAbasto);
operacion.use('/sri',sri);
operacion.use('/agenda',agenda);
function validator(t:string): z.ZodTypeAny {
 if(t.startsWith('id:')) return id;
 if(t.startsWith('enum:')) return z.string().refine(v=>t.slice(5).split(',').includes(v));
 switch(t){case 'n':return z.string().trim().min(1).max(160);case 'short':return z.string().trim().min(1).max(50);case 'unit':return z.string().trim().min(1).max(20);case 'shortopt':return z.string().max(30).nullable().optional();case 'email':return z.string().email().max(254).nullable().optional();case 's':return z.string().max(2000).nullable().optional();case 'money':return z.string().regex(/^\d{1,10}(\.\d{1,4})?$/);case 'int':return z.number().int().min(1).max(65535);case 'bool':return z.boolean();case 'menudate':return z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();case 'weekmask':return z.number().int().min(0).max(127);case 'date':return z.string().regex(/^\d{4}-\d{2}-\d{2}$/);default:throw new Error('Tipo desconocido');}
}
// La estación pertenece a una sucursal; el catálogo de platos pertenece a la empresa.
// Solo una selección explícita modifica las composiciones existentes de esa sucursal.
async function asignarEstacionPlato(conn:import('mysql2/promise').PoolConnection,x:import('../../middlewares/auth').Context,platoId:string,estacionId:string|null|undefined){
 if(estacionId===undefined)return;
 if(!x.permisos.has('menus_diarios.editar')||!x.permisos.has('estaciones.leer'))throw new HttpError(403,'Sin permiso para asignar estaciones de cocina');
 if(estacionId===null){await conn.execute('DELETE FROM platos_estaciones_sucursal WHERE empresa_id=? AND sucursal_id=? AND plato_id=?',[x.empresaId,x.sucursalId,platoId]);await audit(conn,x,'QUITAR_ESTACION_PREDETERMINADA','platos',platoId,null,{sucursal_id:x.sucursalId});return;}
 const [estaciones]=await conn.execute<RowDataPacket[]>('SELECT id FROM estaciones WHERE empresa_id=? AND sucursal_id=? AND id=? AND activo=1 FOR UPDATE',[x.empresaId,x.sucursalId,estacionId]);
 if(!estaciones.length)throw new HttpError(400,'Estación de cocina no válida o inactiva');
 await conn.execute('INSERT INTO platos_estaciones_sucursal(empresa_id,sucursal_id,plato_id,estacion_id) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE estacion_id=VALUES(estacion_id)',[x.empresaId,x.sucursalId,platoId,estacionId]);
 await conn.execute('UPDATE menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id SET mp.estacion_id=? WHERE mp.empresa_id=? AND m.sucursal_id=? AND mp.plato_id=?',[estacionId,x.empresaId,x.sucursalId,platoId]);
 await audit(conn,x,'ASIGNAR_ESTACION','platos',platoId,null,{sucursal_id:x.sucursalId,estacion_id:estacionId});
}
operacion.get('/platos/estaciones-disponibles',requirePermission('estaciones.leer'),async(req,res)=>{const x=req.ctx!;res.json({ok:true,data:await rows('SELECT id,nombre FROM estaciones WHERE empresa_id=? AND sucursal_id=? AND activo=1 ORDER BY nombre',[x.empresaId,x.sucursalId])});});
for(const c of catalogos){
 if(c.key==='gastos')continue;
 const scope=c.scope==='sucursal'; const where='empresa_id=?'+(scope?' AND sucursal_id=?':'');
 operacion.get('/'+c.key,requirePermission(c.key+'.leer'),async(req,res)=>{const x=req.ctx!;if(c.key==='platos'){res.json({ok:true,data:await rows('SELECT p.id,p.categoria_id,p.nombre,p.descripcion,p.imagen_url,p.precio,cat.nombre categoria,pe.estacion_id estacion_predeterminada_id FROM platos p JOIN categorias_menu cat ON cat.empresa_id=p.empresa_id AND cat.id=p.categoria_id LEFT JOIN platos_estaciones_sucursal pe ON pe.empresa_id=p.empresa_id AND pe.plato_id=p.id AND pe.sucursal_id=? WHERE p.empresa_id=? ORDER BY p.id DESC LIMIT 200',[x.sucursalId,x.empresaId])});return;}res.json({ok:true,data:await rows(`SELECT ${c.key==='menus_diarios'?c.columns.map(k=>k==='dias_semana'?`${diasMenu(c.key)} AS dias_semana`:k==='fecha'?`CASE WHEN modalidad='DIARIO' THEN NULL ELSE fecha END AS fecha`:k).join(','):c.columns.join(',')} FROM ${c.key} WHERE ${where} ORDER BY id DESC LIMIT 200`,scope?[x.empresaId,x.sucursalId]:[x.empresaId])});});
 if(!c.fields.length)continue;
 const shape:Record<string,z.ZodTypeAny>={};for(const field of c.fields)shape[field.key]=validator(field.type);
 if(c.key==='platos')shape.estacion_predeterminada_id=id.nullable().optional();
 const schema=z.object(shape).strict().superRefine((d,ctx)=>{if(c.key!=='menus_diarios')return;const valid=d.fecha===null&&(d.modalidad==='PERMANENTE'?d.dias_semana===0:d.dias_semana>=1);if(!valid)ctx.addIssue({code:'custom',message:'Seleccione los días correspondientes a la modalidad'});if(typeof d.fecha==='string'){const dt=new Date(d.fecha+'T00:00:00Z');if(!Number.isFinite(dt.getTime())||dt.toISOString().slice(0,10)!==d.fecha)ctx.addIssue({code:'custom',message:'Fecha inválida'});}});
 operacion.post('/'+c.key,requirePermission(c.key+'.crear'),async(req,res)=>{if(c.key==='bodegas')throw new HttpError(409,'La bodega principal se crea automáticamente al crear una sucursal.');const x=req.ctx!;const data=schema.parse(req.body);if(c.key==='platos')validatePlatoImage(data.imagen_url,x.empresaId);const values:(string|number|null)[]=[x.empresaId];const keys=['empresa_id'];if(scope){keys.push('sucursal_id');values.push(x.sucursalId);}for(const field of c.fields){keys.push(field.key);const v=data[field.key];values.push(typeof v==='boolean'?Number(v):v??null);}
 if(c.key==='mesas'){keys.push('estado','qr_token_hash');values.push('DISPONIBLE',createHash('sha256').update(randomBytes(32)).digest('hex'));}
 const newId=await transaction(async conn=>{if(c.key==='mesas')await limiteLicencia(conn,x.empresaId,'mesas');const rid=await insert(conn,`INSERT INTO ${c.key} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`,values);if(c.key==='platos')await asignarEstacionPlato(conn,x,rid,data.estacion_predeterminada_id);await audit(conn,x,'CREAR',c.key,rid,null,data);return rid;});res.status(201).json({ok:true,id:newId});});
 operacion.put('/'+c.key+'/:id',requirePermission(c.key+'.editar'),async(req,res)=>{
  const x=req.ctx!, rid=id.parse(req.params.id), data=schema.parse(req.body);
  if(c.key==='platos')validatePlatoImage(data.imagen_url,x.empresaId);
  const args=scope?[x.empresaId,x.sucursalId,rid]:[x.empresaId,rid];
  const keys=c.fields.map(f=>f.key);const vals=keys.map(k=>{const v=data[k];return typeof v==='boolean'?Number(v):v??null;});
  await transaction(async conn=>{const [before]=await conn.execute<RowDataPacket[]>(`SELECT ${c.columns.join(',')} FROM ${c.key} WHERE ${where} AND id=? FOR UPDATE`,args);
   if(!before.length)throw new HttpError(404,'Registro no encontrado');
   if(c.key==='insumos' && String(before[0]!.unidad_id)!==String(data.unidad_id))throw new HttpError(409,'La unidad base no puede cambiarse; cree otro insumo');
   if(c.key==='unidades_medida' && before[0]!.dimension!==data.dimension)throw new HttpError(409,'La dimensión no puede cambiarse; cree otra unidad');
   if(c.key==='mesas' && before[0]!.estado!=='DISPONIBLE' && before[0]!.estado!=='INACTIVA')throw new HttpError(409,'No se puede editar una mesa en servicio');
   await conn.execute(`UPDATE ${c.key} SET ${keys.map(k=>k+'=?').join(',')} WHERE ${where} AND id=?`,[...vals,...args]);
   if(c.key==='platos')await asignarEstacionPlato(conn,x,rid,data.estacion_predeterminada_id);
   await audit(conn,x,'EDITAR',c.key,rid,before[0],data);
  });res.json({ok:true,id:rid});
 });
}

operacion.get('/dashboard',requirePermission('dashboard.leer'),async(req,res)=>{const x=req.ctx!;const data=await rows(`SELECT (SELECT COUNT(*) FROM mesas WHERE empresa_id=? AND sucursal_id=?) mesas,(SELECT COUNT(*) FROM pedidos WHERE empresa_id=? AND sucursal_id=?) pedidos,(SELECT COUNT(*) FROM reservas WHERE empresa_id=? AND sucursal_id=?) reservas,(SELECT COUNT(*) FROM cuentas WHERE empresa_id=? AND sucursal_id=? AND estado='ABIERTA') cuentas_abiertas`,Array.from({length:4},()=>[x.empresaId,x.sucursalId]).flat());res.json({ok:true,data:data[0]});});

// Composición del menú diario. No modifica existencias de inventario.
const menuBody=z.object({plato_id:id,estacion_id:id.nullable(),precio:z.string().regex(/^\d{1,10}(\.\d{1,4})?$/),disponible:z.literal(true)}).strict();
// La disponibilidad operativa pertenece al rol Cocina, no al editor de catálogo.
const cocinaRoleSQL=`SELECT r.id FROM miembros_roles mr JOIN roles r ON r.empresa_id=mr.empresa_id AND r.id=mr.rol_id WHERE mr.empresa_id=? AND mr.sucursal_id=? AND mr.miembro_id=? AND LOWER(TRIM(r.nombre))='cocina' LIMIT 1`;
operacion.get('/menus_diarios/:menuId/platos',requirePermission('menus_diarios.leer'),async(req,res)=>{
 const x=req.ctx!, menu=id.parse(req.params.menuId);
 const found=await rows(`SELECT id,nombre,modalidad,${diasMenu()} dias_semana,CASE WHEN modalidad='DIARIO' THEN NULL ELSE DATE_FORMAT(fecha,'%Y-%m-%d') END fecha,activo,DATE_FORMAT(${fechaOperativa},'%Y-%m-%d') fecha_operativa,${vigente()} editable_hoy FROM menus_diarios m WHERE empresa_id=? AND sucursal_id=? AND id=?`,[x.empresaId,x.sucursalId,menu]);if(!found.length)throw new HttpError(404,'Menú no encontrado');
 const rolCocina=(await rows(cocinaRoleSQL,[x.empresaId,x.sucursalId,x.miembroId])).length>0;
 const permisoCocina=x.permisos.has('comandas.preparar');
 const cocina=rolCocina&&permisoCocina;
 const data=await rows(`SELECT mp.id,mp.plato_id,p.nombre,p.descripcion,p.imagen_url,cat.nombre categoria,mp.estacion_id,e.nombre estacion,mp.precio,${disponible()} disponible,(p.activo=1 AND cat.activo=1 AND (mp.estacion_id IS NULL OR e.activo=1)) habilitado_catalogo FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id JOIN platos p ON p.empresa_id=mp.empresa_id AND p.id=mp.plato_id JOIN categorias_menu cat ON cat.empresa_id=p.empresa_id AND cat.id=p.categoria_id LEFT JOIN estaciones e ON e.empresa_id=mp.empresa_id AND e.id=mp.estacion_id AND e.sucursal_id=m.sucursal_id WHERE m.empresa_id=? AND m.sucursal_id=? AND m.id=? ORDER BY cat.nombre,p.nombre`,[x.empresaId,x.sucursalId,menu]);
 res.json({ok:true,data,menu:found[0],rol_cocina:rolCocina,permiso_preparar:permisoCocina,puede_cambiar_disponibilidad:cocina&&Number(found[0]!.editable_hoy)===1});
});
operacion.patch('/menus_diarios/:menuId/platos/:id/disponibilidad',requirePermission('menus_diarios.leer'),requirePermission('comandas.preparar'),async(req,res)=>{
 const x=req.ctx!,menu=id.parse(req.params.menuId),rid=id.parse(req.params.id),d=z.object({disponible:z.boolean()}).strict().parse(req.body);
 await transaction(async c=>{
  const [roles]=await c.execute<RowDataPacket[]>(cocinaRoleSQL,[x.empresaId,x.sucursalId,x.miembroId]);if(!roles.length)throw new HttpError(403,'Solo el rol Cocina puede cambiar la disponibilidad');
  const [r]=await c.execute<RowDataPacket[]>(`SELECT ${disponible()} disponible,${vigente()} editable_hoy FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id WHERE m.empresa_id=? AND m.sucursal_id=? AND m.id=? AND mp.id=? FOR UPDATE`,[x.empresaId,x.sucursalId,menu,rid]);if(!r.length)throw new HttpError(404,'Plato del menú no encontrado');if(Number(r[0]!.editable_hoy)!==1)throw new HttpError(409,'Solo se puede cambiar el menú activo de hoy');
  if(Boolean(Number(r[0]!.disponible))===d.disponible)return;
  await c.execute(`UPDATE menus_platos SET disponible=?,fecha_agotado=IF(?=1,NULL,${fechaOperativa}) WHERE empresa_id=? AND menu_id=? AND id=?`,[Number(d.disponible),Number(d.disponible),x.empresaId,menu,rid]);await audit(c,x,'DISPONIBILIDAD','menus_platos',rid,{disponible:Boolean(Number(r[0]!.disponible)),menu_id:menu},{disponible:d.disponible,menu_id:menu});
 });res.json({ok:true,id:rid});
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
 const x=req.ctx!,menu=id.parse(req.params.menuId),rid=id.parse(req.params.id),d=menuBody.omit({plato_id:true,disponible:true}).partial().strict().refine(v=>Object.keys(v).length>0).parse(req.body);
 await transaction(async c=>{
  const [r]=await c.execute<RowDataPacket[]>('SELECT mp.* FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id WHERE m.empresa_id=? AND m.sucursal_id=? AND m.id=? AND mp.id=? FOR UPDATE',[x.empresaId,x.sucursalId,menu,rid]);if(!r.length)throw new HttpError(404,'Plato del menú no encontrado');
  if(d.estacion_id){const [e]=await c.execute<RowDataPacket[]>('SELECT id FROM estaciones WHERE empresa_id=? AND sucursal_id=? AND id=?',[x.empresaId,x.sucursalId,d.estacion_id]);if(!e.length)throw new HttpError(400,'Estación no válida');}
  const keys=Object.keys(d) as (keyof typeof d)[];await c.execute(`UPDATE menus_platos SET ${keys.map(k=>k+'=?').join(',')} WHERE empresa_id=? AND menu_id=? AND id=?`,[...keys.map(k=>typeof d[k]==='boolean'?Number(d[k]):d[k]??null),x.empresaId,menu,rid]);await audit(c,x,'EDITAR','menus_platos',rid,r[0],d);
 });res.json({ok:true,id:rid});
});
