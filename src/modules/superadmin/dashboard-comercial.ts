import {Router} from 'express';
import {z} from 'zod';
import type {RowDataPacket} from 'mysql2/promise';
import {transaction} from '../../database/pool';

// Read-only commercial metrics. Mounted behind the existing Superadmin session guard.
export const dashboardComercial=Router();
const estado=`CASE WHEN e.activo=0 THEN 'SUSPENDIDA' WHEN s.id IS NULL THEN 'SIN_PLAN' WHEN s.estado='CANCELADA' THEN 'CANCELADA' WHEN s.vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE s.estado END`;
const cobrado="p.estado IN ('CONFIRMADO','APLICADO') AND p.confirmado_en IS NOT NULL";
dashboardComercial.get('/',async(req,res)=>{
 const {dias}=z.object({dias:z.enum(['7','30','90','365']).default('30')}).parse(req.query);
 const data=await transaction(async c=>{
  const read=async(sql:string,params:(string|number)[]=[]) => (await c.execute<RowDataPacket[]>(sql,params))[0];
  const [clock]=await read(`SELECT DATE_FORMAT(DATE_SUB(DATE(DATE_SUB(UTC_TIMESTAMP(),INTERVAL 5 HOUR)),INTERVAL ? DAY),'%Y-%m-%d') desde,DATE_FORMAT(DATE_ADD(DATE(DATE_SUB(UTC_TIMESTAMP(),INTERVAL 5 HOUR)),INTERVAL 1 DAY),'%Y-%m-%d') hasta_exclusivo,DATE_FORMAT(UTC_TIMESTAMP(),'%Y-%m-%dT%H:%i:%sZ') actualizado`,[Number(dias)-1]);
  const from=String(clock!.desde),until=String(clock!.hasta_exclusivo);
  const range=`p.confirmado_en>=DATE_ADD(?,INTERVAL 5 HOUR) AND p.confirmado_en<DATE_ADD(?,INTERVAL 5 HOUR)`;
  const [empresas]=await read(`SELECT COUNT(*) total,COALESCE(SUM(e.activo=1),0) activas,COALESCE(SUM(e.activo=0),0) inactivas,COALESCE(SUM(e.creado_en>=DATE_ADD(?,INTERVAL 5 HOUR) AND e.creado_en<DATE_ADD(?,INTERVAL 5 HOUR)),0) nuevas FROM empresas e`,[from,until]);
  const estados=await read(`SELECT ${estado} estado,COUNT(*) cantidad FROM empresas e LEFT JOIN saas_suscripciones s ON s.empresa_id=e.id GROUP BY ${estado}`);
  const [contratos]=await read(`SELECT COALESCE(SUM(CASE WHEN s.periodicidad='ANUAL' THEN s.precio/12 ELSE s.precio END),0) mrr,COALESCE(SUM(s.periodicidad='MENSUAL'),0) mensuales,COALESCE(SUM(s.periodicidad='ANUAL'),0) anuales,COALESCE(SUM(s.vencimiento<=UTC_TIMESTAMP(6)+INTERVAL 7 DAY),0) vence7,COALESCE(SUM(s.vencimiento<=UTC_TIMESTAMP(6)+INTERVAL 30 DAY),0) vence30 FROM saas_suscripciones s JOIN empresas e ON e.id=s.empresa_id WHERE e.activo=1 AND s.estado='ACTIVA' AND s.vencimiento>UTC_TIMESTAMP(6) AND s.moneda='USD'`);
  const [caja]=await read(`SELECT COUNT(*) pagos,COUNT(DISTINCT p.empresa_id) empresas_pagadoras,COALESCE(SUM(p.monto_centavos),0) bruto,COALESCE(SUM(p.iva_centavos),0) iva,COALESCE(SUM(p.monto_centavos-p.iva_centavos),0) base,COALESCE(SUM(CASE WHEN p.periodicidad='ANUAL' THEN p.monto_centavos ELSE 0 END),0) anual,COALESCE(SUM(CASE WHEN p.periodicidad='MENSUAL' THEN p.monto_centavos ELSE 0 END),0) mensual FROM saas_payphone_pagos p WHERE ${cobrado} AND ${range}`,[from,until]);
  const [alertas]=await read(`SELECT COALESCE(SUM(estado='REVISION'),0) revision,COALESCE(SUM(estado='CONFIRMADO'),0) confirmado,COALESCE(SUM(estado='PENDIENTE' AND (vence>UTC_TIMESTAMP(6) OR callback_id IS NOT NULL)),0) pendiente FROM saas_payphone_pagos`);
  const planes=await read(`SELECT CAST(s.plan_id AS CHAR) id,COALESCE(JSON_UNQUOTE(JSON_EXTRACT(s.plan_snapshot,'$.nombre')),pl.nombre) plan,COUNT(*) cantidad,COALESCE(SUM(s.periodicidad='MENSUAL'),0) mensuales,COALESCE(SUM(s.periodicidad='ANUAL'),0) anuales FROM saas_suscripciones s JOIN empresas e ON e.id=s.empresa_id JOIN saas_planes pl ON pl.id=s.plan_id WHERE e.activo=1 AND s.estado='ACTIVA' AND s.vencimiento>UTC_TIMESTAMP(6) GROUP BY s.plan_id,plan ORDER BY cantidad DESC,plan`);
  const format=Number(dias)>90?'%Y-%m':'%Y-%m-%d';
  const serie=await read(`SELECT DATE_FORMAT(DATE_SUB(p.confirmado_en,INTERVAL 5 HOUR),'${format}') periodo,COUNT(*) pagos,COALESCE(SUM(p.monto_centavos),0) bruto FROM saas_payphone_pagos p WHERE ${cobrado} AND ${range} GROUP BY periodo ORDER BY periodo`,[from,until]);
  const altas=await read(`SELECT DATE_FORMAT(DATE_SUB(e.creado_en,INTERVAL 5 HOUR),'${format}') periodo,COUNT(*) cantidad FROM empresas e WHERE e.creado_en>=DATE_ADD(?,INTERVAL 5 HOUR) AND e.creado_en<DATE_ADD(?,INTERVAL 5 HOUR) GROUP BY periodo ORDER BY periodo`,[from,until]);
  const [movimientos]=await read(`SELECT COALESCE(SUM(h.accion='renovar' OR (h.accion='pago_payphone' AND h.anterior IS NOT NULL AND JSON_UNQUOTE(JSON_EXTRACT(h.anterior,'$.estado'))='ACTIVA' AND CAST(JSON_UNQUOTE(JSON_EXTRACT(h.anterior,'$.vencimiento')) AS DATETIME(6))>h.creado_en AND JSON_UNQUOTE(JSON_EXTRACT(h.anterior,'$.plan_id'))=JSON_UNQUOTE(JSON_EXTRACT(h.nuevo,'$.plan_id')) AND JSON_UNQUOTE(JSON_EXTRACT(h.anterior,'$.periodicidad'))=JSON_UNQUOTE(JSON_EXTRACT(h.nuevo,'$.periodicidad')))),0) renovaciones FROM saas_suscripcion_historial h WHERE h.creado_en>=DATE_ADD(?,INTERVAL 5 HOUR) AND h.creado_en<DATE_ADD(?,INTERVAL 5 HOUR)`,[from,until]);
  const vencimientos=await read(`SELECT CAST(e.id AS CHAR) empresa_id,e.nombre empresa,COALESCE(JSON_UNQUOTE(JSON_EXTRACT(s.plan_snapshot,'$.nombre')),pl.nombre) plan,s.periodicidad,DATE_FORMAT(s.vencimiento,'%Y-%m-%dT%H:%i:%sZ') vencimiento,GREATEST(0,CEIL(TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(6),s.vencimiento)/86400)) dias,s.estado FROM saas_suscripciones s JOIN empresas e ON e.id=s.empresa_id JOIN saas_planes pl ON pl.id=s.plan_id WHERE e.activo=1 AND s.estado IN ('ACTIVA','PRUEBA') AND s.vencimiento>UTC_TIMESTAMP(6) AND s.vencimiento<=UTC_TIMESTAMP(6)+INTERVAL 30 DAY ORDER BY s.vencimiento,e.id LIMIT 20`);
  const recientes=await read(`SELECT p.client_tx,e.nombre empresa,JSON_UNQUOTE(JSON_EXTRACT(p.plan_snapshot,'$.nombre')) plan,p.periodicidad,p.estado,p.monto_centavos,DATE_FORMAT(p.confirmado_en,'%Y-%m-%dT%H:%i:%sZ') fecha FROM saas_payphone_pagos p JOIN empresas e ON e.id=p.empresa_id WHERE ${cobrado} AND ${range} ORDER BY p.confirmado_en DESC,p.client_tx LIMIT 15`,[from,until]);
  // Fill missing calendar buckets, including zero-revenue periods.
  const buckets=[];const cursor=new Date(from+'T00:00:00Z');const end=new Date(until+'T00:00:00Z');if(format==='%Y-%m')cursor.setUTCDate(1);
  const byCash=new Map(serie.map(r=>[String(r.periodo),r])),byNew=new Map(altas.map(r=>[String(r.periodo),r]));
  while(cursor<end){const key=cursor.toISOString().slice(0,format==='%Y-%m'?7:10);const r=byCash.get(key);buckets.push({periodo:key,bruto:Number(r?.bruto??0),pagos:Number(r?.pagos??0),altas:Number(byNew.get(key)?.cantidad??0)});if(format==='%Y-%m')cursor.setUTCMonth(cursor.getUTCMonth()+1);else cursor.setUTCDate(cursor.getUTCDate()+1);}
  return {desde:from,hasta_exclusivo:until,actualizado:clock!.actualizado,empresas,estados,contratos,caja,alertas,planes,serie:buckets,movimientos,vencimientos,recientes};
 });res.json({ok:true,data});
});
