import {Router} from 'express';
import {z} from 'zod';
import {requirePermission,id} from '../../middlewares/auth';
import {rows} from '../../database/pool';
import {fail} from './caja';
import {repartidorActivo} from './repartidores';
export const historialRepartidor=Router();
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v;},'Fecha inválida');
const filters=z.object({desde:day,hasta:day,empresa:id.optional(),sucursal:id.optional(),pedido:z.string().regex(/^\d{1,20}$/).optional(),reporte:z.enum(['1']).optional(),pagina:z.coerce.number().int().min(1).max(100000).default(1)}).strict();
// Only completed deliveries assigned to the authenticated user in currently authorized courier memberships.
// Audit timestamps are authoritative; old deliveries without audit use updated_en as an approximate completion date.
const source=`WITH historial AS (
 SELECT p.id,p.empresa_id,p.sucursal_id,em.nombre empresa,su.nombre sucursal, w.id pedido_web_id, p.canal, e.tarifa,e.comision_modo,e.comision_valor,e.comision_admin,e.ganancia_repartidor, COALESCE(w.sector_nombre,z.nombre,(SELECT NULLIF(JSON_UNQUOTE(JSON_EXTRACT(a.nuevo,'$.sector')),'null') FROM auditoria a WHERE a.empresa_id=p.empresa_id AND a.sucursal_id=p.sucursal_id AND a.entidad='pedidos' AND a.entidad_id=p.id AND a.accion='CREAR' AND JSON_EXTRACT(a.nuevo,'$.sector') IS NOT NULL ORDER BY a.id DESC LIMIT 1)) sector,
 (SELECT MAX(a.creado_en) FROM auditoria a WHERE a.empresa_id=e.empresa_id AND a.sucursal_id=p.sucursal_id AND a.entidad='entregas' AND a.entidad_id=e.id AND JSON_UNQUOTE(JSON_EXTRACT(a.nuevo,'$.repartidor_id'))=CAST(e.repartidor_id AS CHAR) AND a.accion='ASIGNAR') asignado_en,
 (SELECT MAX(a.creado_en) FROM auditoria a WHERE a.empresa_id=e.empresa_id AND a.sucursal_id=p.sucursal_id AND a.entidad='entregas' AND a.entidad_id=e.id AND a.accion='ESTADO' AND JSON_UNQUOTE(JSON_EXTRACT(a.nuevo,'$.estado'))='ENTREGADO') entrega_audit,
 e.actualizado_en
 FROM entregas e JOIN pedidos p ON p.empresa_id=e.empresa_id AND p.id=e.pedido_id
 JOIN miembros m ON m.empresa_id=e.empresa_id AND m.id=e.repartidor_id AND m.activo=1
 JOIN empresas em ON em.id=p.empresa_id AND em.activo=1
 JOIN sucursales su ON su.empresa_id=p.empresa_id AND su.id=p.sucursal_id AND su.activo=1
 JOIN repartidores_delivery rd ON rd.empresa_id=m.empresa_id AND rd.miembro_id=m.id AND rd.sucursal_id=p.sucursal_id AND rd.activo=1
 LEFT JOIN pedidos_web_marketplace w ON w.empresa_id=p.empresa_id AND w.sucursal_id=p.sucursal_id AND w.pedido_operativo_id=p.id
 LEFT JOIN zonas_delivery z ON z.empresa_id=e.empresa_id AND z.id=e.zona_id
 WHERE m.usuario_id=? AND (? IS NULL OR p.empresa_id=?) AND (? IS NULL OR p.sucursal_id=?) AND EXISTS (SELECT 1 FROM miembros_roles mr JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id JOIN permisos pe ON pe.id=rp.permiso_id AND pe.codigo='delivery.repartir' WHERE mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id AND mr.sucursal_id=p.sucursal_id) AND p.tipo='DELIVERY' AND e.estado='ENTREGADO'
), fechas AS (SELECT *,COALESCE(entrega_audit,actualizado_en) entregado_en FROM historial)`;
historialRepartidor.get('/',requirePermission('delivery.repartir'),async(req,res)=>{
 const x=req.ctx!;if(!await repartidorActivo(x,x.miembroId))return fail('Perfil de reparto no habilitado',403);
 const d=filters.parse(req.query);if(d.desde>d.hasta)return fail('Rango de fechas inválido',400);
 const params=[x.usuarioId,d.empresa||null,d.empresa||null,d.sucursal||null,d.sucursal||null];
 const local="DATE(DATE_SUB(entregado_en,INTERVAL 5 HOUR))";
 const today="DATE(DATE_SUB(UTC_TIMESTAMP(),INTERVAL 5 HOUR))";
 const [stats]=await rows(`${source} SELECT COUNT(CASE WHEN ${local}=${today} THEN 1 END) hoy,COUNT(CASE WHEN ${local} BETWEEN DATE_SUB(${today},INTERVAL WEEKDAY(${today}) DAY) AND ${today} THEN 1 END) semana,COUNT(CASE WHEN YEAR(${local})=YEAR(${today}) AND MONTH(${local})=MONTH(${today}) AND ${local}<=${today} THEN 1 END) mes FROM fechas`,params);
 const where=` WHERE ${local} BETWEEN ? AND ?${d.pedido?' AND (id=? OR pedido_web_id=?)':''}`;
 const args=[...params,d.desde,d.hasta,...(d.pedido?[d.pedido,d.pedido]:[])];
 const [count]=await rows(`${source} SELECT COUNT(*) total,COALESCE(SUM(tarifa),0) tarifas,COALESCE(SUM(comision_admin),0) comision,COALESCE(SUM(ganancia_repartidor),0) ganancia,COUNT(CASE WHEN ganancia_repartidor IS NULL THEN 1 END) sin_valorar FROM fechas${where}`,args);
 const fields='id,empresa_id,sucursal_id,empresa,sucursal,pedido_web_id,canal,tarifa,sector,comision_modo,comision_valor,comision_admin,ganancia_repartidor,asignado_en,entregado_en,entrega_audit IS NULL fecha_estimada,CASE WHEN entrega_audit IS NOT NULL AND asignado_en<=entregado_en THEN TIMESTAMPDIFF(SECOND,asignado_en,entregado_en) ELSE NULL END duracion_segundos';
 if(d.reporte){
  if(Number(count?.total)>10000)return fail('Reduce el rango de fechas (máximo 10000 entregas por reporte)',400);
  const data=await rows(`${source} SELECT ${fields} FROM fechas${where} ORDER BY entregado_en DESC,empresa_id DESC,sucursal_id DESC,id DESC LIMIT 10001`,args);
  if(data.length>10000)return fail('Reduce el rango de fechas',400);
  const [identity]=await rows("SELECT nombre repartidor,'Reporte multiempresa' empresa,'Sucursales según filtro' sucursal FROM usuarios WHERE id=?",[x.usuarioId]);
  if(identity&&data.length&&data.every(row=>String(row.empresa_id)===String(data[0]!.empresa_id)))identity.empresa=data[0]!.empresa;
  if(identity&&data.length&&data.every(row=>String(row.sucursal_id)===String(data[0]!.sucursal_id)))identity.sucursal=data[0]!.sucursal;
  return res.json({ok:true,data,identity});
 }
 const data=await rows(`${source} SELECT ${fields} FROM fechas${where} ORDER BY entregado_en DESC,empresa_id DESC,sucursal_id DESC,id DESC LIMIT 25 OFFSET ?`,[...args,(d.pagina-1)*25]);
 const empresas=await rows(`${source} SELECT empresa_id,sucursal_id,empresa,sucursal,COUNT(*) entregas,COALESCE(SUM(ganancia_repartidor),0) ganancia FROM fechas${where} GROUP BY empresa_id,sucursal_id,empresa,sucursal ORDER BY empresa,sucursal`,args);
 res.json({ok:true,data,stats,empresas,resumen:{tarifas:count?.tarifas||0,comision:count?.comision||0,ganancia:count?.ganancia||0,sinValorar:Number(count?.sin_valorar||0)},total:Number(count?.total||0),pagina:d.pagina,porPagina:25});
});
