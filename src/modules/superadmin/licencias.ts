import type { Request, Response, NextFunction } from 'express';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { rows } from '../../database/pool';
import { HttpError } from '../../shared/errors';
const sql=`SELECT CASE WHEN estado='CANCELADA' THEN 'CANCELADA' WHEN inicio>UTC_TIMESTAMP(6) THEN 'PENDIENTE' WHEN vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE estado END estado,plan_snapshot,vencimiento FROM saas_suscripciones WHERE empresa_id=?`;
export async function licencia(empresa:string,c?:PoolConnection){
 const data=c?(await c.execute<RowDataPacket[]>(sql,[empresa]))[0]:await rows(sql,[empresa]);
 const r=data[0];const snapshot=r?(typeof r.plan_snapshot==='string'?JSON.parse(r.plan_snapshot):r.plan_snapshot):null;
 return {estado:String(r?.estado??'SIN_SUSCRIPCION'),vigente:!!r&&['ACTIVA','PRUEBA'].includes(r.estado),vencimiento:r?.vencimiento??null,modulos:Array.isArray(snapshot?.modulos)?snapshot.modulos as string[]:[],max_mesas:snapshot?.max_mesas??null,max_usuarios:snapshot?.max_usuarios??null,max_sucursales:snapshot?.max_sucursales??null};
}
export async function exigirLicencia(empresa:string,modulo?:string,c?:PoolConnection){const l=await licencia(empresa,c);if(!l.vigente)throw new HttpError(403,'Suscripción sin vigencia. Contacte a administración.');if(modulo&&!l.modulos.includes(modulo))throw new HttpError(403,'Módulo no incluido en su suscripción: '+modulo);return l;}
export async function limiteLicencia(c:PoolConnection,empresa:string,recurso:'mesas'|'usuarios'|'sucursales'){
 await c.execute('SELECT id FROM empresas WHERE id=? FOR UPDATE',[empresa]);const l=await exigirLicencia(empresa,undefined,c);const max=l[`max_${recurso}`];if(max===null)return;
 const tabla=recurso==='usuarios'?'miembros':recurso;
 const [r]=await c.execute<RowDataPacket[]>(`SELECT COUNT(*) total FROM ${tabla} WHERE empresa_id=?`,[empresa]);if(Number(r[0]?.total)>=Number(max))throw new HttpError(409,`Límite de ${recurso} alcanzado (${max}).`);
}
// Existing service completion and fiscal documents are deliberately not blocked here.
export async function licenciaOperacion(req:Request,_res:Response,next:NextFunction){
 const p=req.path.replace(/\/$/,'');const root=p.split('/')[1]||'';const write=!['GET','HEAD','OPTIONS'].includes(req.method);let modulo:string|undefined;let nueva=false;
 if(root==='abasto'){modulo=/^\/abasto\/(ordenes|precios|solicitudes-compra)/.test(p)?'compras':'inventario';}
 else if(['cocina-abasto','insumos','unidades_medida','bodegas'].includes(root))modulo='inventario';
 else if(['proveedores','ordenes_compra'].includes(root))modulo='compras';
 else if(['comercial','promociones','clientes'].includes(root))modulo='fidelizacion';
 else if(['indicadores','gastos','finanzas'].includes(root)||p==='/sri/registro-ventas')modulo='finanzas';
 else if(root==='qr'){modulo='qr';}
 else if(root==='marketplace'||p==='/agenda/web')modulo='marketplace';
 else if(root==='sri'&& !p.startsWith('/sri/cuentas'))modulo='sri';
 else if(root==='reservas')modulo='reservas';
 else if(root==='agenda'){
  if(/^\/agenda\/(reservas|portal|payphone)/.test(p)&&!/^\/agenda\/reservas\/[^/]+\//.test(p))modulo='reservas';
  else if(p==='/agenda/externos'&&write)modulo='delivery';
  else if(/^\/agenda\/(zonas|sectores|repartidores|regularizar-entregas)/.test(p))modulo='delivery';
 }else if(['mesas','estaciones','categorias_menu','platos','menus_diarios'].includes(root))modulo='operacion';
 if(write&&(/^\/servicio\/(mesas\/[^/]+\/abrir|pedidos)$/.test(p)||/^\/caja\/cajas\/[^/]+\/abrir$/.test(p))) {modulo='operacion';nueva=true;}
 if(modulo){const l=await licencia(req.ctx!.empresaId);if(!l.modulos.includes(modulo))throw new HttpError(403,'Módulo no incluido en su suscripción: '+modulo);if((write||nueva)&&!l.vigente)throw new HttpError(403,'Suscripción sin vigencia. Contacte a administración.');}
 next();
}
