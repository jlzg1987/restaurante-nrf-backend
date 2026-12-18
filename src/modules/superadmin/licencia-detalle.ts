import { rows } from '../../database/pool';
import { HttpError } from '../../shared/errors';
import { catalogo } from './planes';

// One statement: consistent snapshot and usage, scoped to the whole tenant.
export async function licenciaDetalle(empresaId:string){
 const [r]=await rows(`SELECT CAST(e.id AS CHAR) empresa_id,e.nombre empresa,e.activo empresa_activa,e.es_demo,
 CASE WHEN s.id IS NULL THEN 'SIN_SUSCRIPCION' WHEN s.estado='CANCELADA' THEN 'CANCELADA' WHEN s.inicio>UTC_TIMESTAMP(6) THEN 'PENDIENTE' WHEN s.vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE s.estado END estado,
 s.plan_snapshot,s.periodicidad,s.precio,s.moneda,s.inicio,s.vencimiento,
 GREATEST(0,CEIL(TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(6),s.vencimiento)/86400)) dias_restantes,
 (SELECT COUNT(*) FROM miembros WHERE empresa_id=e.id) usuarios,
 (SELECT COUNT(*) FROM mesas WHERE empresa_id=e.id) mesas,
 (SELECT COUNT(*) FROM sucursales WHERE empresa_id=e.id) sucursales
 FROM empresas e LEFT JOIN saas_suscripciones s ON s.empresa_id=e.id WHERE e.id=?`,[empresaId]);
 if(!r)throw new HttpError(404,'Empresa no encontrada');
 if(Number(r.es_demo))return {empresa_id:r.empresa_id,empresa:r.empresa,empresa_activa:Boolean(Number(r.empresa_activa)),es_demo:true,estado:'DEMO',vigente:Boolean(Number(r.empresa_activa)),plan:'Demo',periodicidad:null,precio:'0.00',moneda:'USD',inicio:null,vencimiento:null,dias_restantes:null,
 recursos:(['sucursales','usuarios','mesas'] as const).map(k=>({codigo:k,usados:Number(r[k]),limite:null})),
 modulos:catalogo.map(m=>({...m,contratado:true}))};
 const p=typeof r.plan_snapshot==='string'?JSON.parse(r.plan_snapshot):r.plan_snapshot;
 const vigente=['ACTIVA','PRUEBA'].includes(r.estado)&&Boolean(Number(r.empresa_activa));
 const modulos=Array.isArray(p?.modulos)?p.modulos:[];
 return {empresa_id:r.empresa_id,empresa:r.empresa,empresa_activa:Boolean(Number(r.empresa_activa)),es_demo:false,estado:r.estado,vigente,plan:p?.nombre??null,periodicidad:r.periodicidad,precio:r.precio,moneda:r.moneda,inicio:r.inicio,vencimiento:r.vencimiento,dias_restantes:vigente?Number(r.dias_restantes??0):0,
 recursos:(['sucursales','usuarios','mesas'] as const).map(k=>({codigo:k,usados:Number(r[k]),limite:p?.[`max_${k}`]??null})),
 modulos:catalogo.map(m=>({...m,contratado:modulos.includes(m.codigo)}))};
}
