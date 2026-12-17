import {Router} from 'express';
import {z} from 'zod';
import {requirePermission} from '../../middlewares/auth';
import {transaction} from '../../database/pool';
import {q,scope,fail} from './caja';
export const finanzas=Router();
const fecha=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s&&s>='2000-01-01'&&s<='2099-12-31';});
// All branches are scoped by the authenticated tenant middleware; no client-provided SQL scope.
finanzas.get('/',requirePermission('finanzas.ventas.leer'),async(req,res)=>{
 const x=req.ctx!,f=z.object({desde:fecha,hasta:fecha}).strict().parse(req.query);
 const days=(Date.parse(f.hasta)-Date.parse(f.desde))/86400000;if(days<0||days>365)fail('Rango máximo de 366 días',400);
 const s=scope(x),a=[...s,f.desde,f.hasta];
 const range=(c:string)=>`${c}>=DATE_ADD(?,INTERVAL 5 HOUR) AND ${c}<DATE_ADD(DATE_ADD(?,INTERVAL 1 DAY),INTERVAL 5 HOUR)`;
 const day=(c:string)=>`DATE_FORMAT(DATE_SUB(${c},INTERVAL 5 HOUR),'%Y-%m-%d')`;
 const data=await transaction(async c=>{
  // Provider confirmation is authoritative for valid web payments, before and after operational materialization.
  const ledger=`SELECT p.creado_en fecha,p.metodo metodo,p.monto monto,'CAJA' origen FROM pagos p JOIN cuentas a ON a.empresa_id=p.empresa_id AND a.id=p.cuenta_id WHERE a.empresa_id=? AND a.sucursal_id=? AND p.estado='CONFIRMADO' AND NOT EXISTS(SELECT 1 FROM reservas_payphone r WHERE r.empresa_id=p.empresa_id AND r.sucursal_id=a.sucursal_id AND r.cuenta_id=p.cuenta_id AND p.clave_idempotencia=CONCAT('web-',r.client_tx) AND r.estado='PAGADO' AND r.confirmado_en IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM pedidos_web_marketplace w WHERE w.empresa_id=p.empresa_id AND w.sucursal_id=a.sucursal_id AND w.cuenta_id=p.cuenta_id AND p.clave_idempotencia=CONCAT('marketplace-',w.client_tx) AND w.estado IN ('PAGADO','PAGADO_PENDIENTE_PROCESO','PAGADO_PENDIENTE_AUTORIZACION') AND w.confirmado_en IS NOT NULL) AND ${range('p.creado_en')}
  UNION ALL SELECT r.confirmado_en,'PAYPHONE',r.monto_centavos/100,'RESERVA_WEB' FROM reservas_payphone r WHERE r.empresa_id=? AND r.sucursal_id=? AND r.estado='PAGADO' AND ${range('r.confirmado_en')}
  UNION ALL SELECT w.confirmado_en,'PAYPHONE',w.monto_centavos/100,'MARKETPLACE' FROM pedidos_web_marketplace w WHERE w.empresa_id=? AND w.sucursal_id=? AND w.estado IN ('PAGADO','PAGADO_PENDIENTE_PROCESO','PAGADO_PENDIENTE_AUTORIZACION') AND ${range('w.confirmado_en')}`;
  const cobros=await q(c,`SELECT ${day('fecha')} dia,metodo,origen,SUM(monto) total,COUNT(*) cantidad FROM (${ledger}) l GROUP BY dia,metodo,origen ORDER BY dia`,[...a,...a,...a]);
  const gastos=await q(c,`SELECT ${day('COALESCE(fecha_pago,fecha)')} dia,categoria,COALESCE(metodo_pago,'SIN_REGISTRO') metodo,SUM(monto) total,COUNT(*) cantidad,SUM(CASE WHEN fecha_pago IS NULL THEN 1 ELSE 0 END) historicos FROM gastos WHERE empresa_id=? AND sucursal_id=? AND estado='PAGADO' AND ${range('COALESCE(fecha_pago,fecha)')} GROUP BY dia,categoria,metodo ORDER BY dia`,a);
  const proveedores=await q(c,`SELECT ${day('p.creado_en')} dia,p.metodo,SUM(p.monto) total,COUNT(*) cantidad FROM pagos_proveedor p JOIN facturas_proveedor f ON f.empresa_id=p.empresa_id AND f.id=p.factura_id JOIN ordenes_compra o ON o.empresa_id=f.empresa_id AND o.id=f.orden_id WHERE o.empresa_id=? AND o.sucursal_id=? AND ${range('p.creado_en')} GROUP BY dia,p.metodo ORDER BY dia`,a);
  const compras=await q(c,`SELECT ${day('r.creado_en')} dia,SUM(ri.cantidad_aceptada*l.costo_unitario) total FROM recepciones r JOIN ordenes_compra o ON o.empresa_id=r.empresa_id AND o.id=r.orden_id JOIN recepciones_items ri ON ri.empresa_id=r.empresa_id AND ri.recepcion_id=r.id JOIN lotes l ON l.empresa_id=ri.empresa_id AND l.id=ri.lote_id WHERE r.empresa_id=? AND o.sucursal_id=? AND ${range('r.creado_en')} GROUP BY dia ORDER BY dia`,a);
  const ventas=await q(c,`SELECT ${day('fecha')} dia,SUM(total) total,COUNT(*) cantidad FROM (SELECT a.id,SUM(p.monto) total,MAX(p.creado_en) fecha FROM cuentas a JOIN pagos p ON p.empresa_id=a.empresa_id AND p.cuenta_id=a.id AND p.estado='CONFIRMADO' WHERE a.empresa_id=? AND a.sucursal_id=? AND a.estado='PAGADA' GROUP BY a.id HAVING ${range('MAX(p.creado_en)')}) v GROUP BY dia ORDER BY dia`,a);
  const [pendientes]=await q(c,"SELECT COUNT(*) cantidad,COALESCE(SUM(monto),0) total FROM gastos WHERE empresa_id=? AND sucursal_id=? AND estado='PENDIENTE'",s);
  const [deuda]=await q(c,`SELECT COALESCE(SUM(GREATEST(f.total-COALESCE(p.total,0),0)),0) total FROM facturas_proveedor f JOIN ordenes_compra o ON o.empresa_id=f.empresa_id AND o.id=f.orden_id LEFT JOIN (SELECT factura_id,SUM(monto) total FROM pagos_proveedor WHERE empresa_id=? GROUP BY factura_id) p ON p.factura_id=f.id WHERE o.empresa_id=? AND o.sucursal_id=?`,[x.empresaId,...s]);
  const caja=await q(c,`SELECT m.tipo,SUM(m.monto) total,COUNT(*) cantidad FROM movimientos_caja m JOIN turnos_caja t ON t.empresa_id=m.empresa_id AND t.id=m.turno_id JOIN cajas b ON b.empresa_id=t.empresa_id AND b.id=t.caja_id WHERE b.empresa_id=? AND b.sucursal_id=? AND ${range('m.creado_en')} GROUP BY m.tipo`,a);
  const anticipos=await q(c,`SELECT ar.estado,SUM(ar.monto) total,COUNT(*) cantidad FROM anticipos_reserva ar JOIN reservas r ON r.empresa_id=ar.empresa_id AND r.id=ar.reserva_id WHERE r.empresa_id=? AND r.sucursal_id=? AND ${range('ar.creado_en')} GROUP BY ar.estado`,a);
  const revision=await q(c,`SELECT 'RESERVAS' origen,COUNT(*) cantidad FROM reservas_payphone WHERE empresa_id=? AND sucursal_id=? AND estado='REVISION' AND ${range('confirmado_en')} UNION ALL SELECT 'MARKETPLACE',COUNT(*) FROM pedidos_web_marketplace WHERE empresa_id=? AND sucursal_id=? AND estado='REVISION' AND ${range('confirmado_en')}`,[...a,...a]);
  return {cobros,gastos,proveedores,compras,ventas,pendientes,deuda,caja,anticipos,revision};
 });res.set('Cache-Control','no-store').json({ok:true,data});
});
