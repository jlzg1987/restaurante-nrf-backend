import type {PoolConnection} from 'mysql2/promise';
import type {Context} from '../../middlewares/auth';
import {q,scope} from './caja';
import {distribution} from './delivery-distribution';
// Called inside the same transaction as assignment; the existing snapshot survives reassignment.
export async function snapshotDelivery(c:PoolConnection,x:Context,deliveryId:string){
 const [e]=await q(c,'SELECT tarifa,comision_modo FROM entregas WHERE empresa_id=? AND id=? FOR UPDATE',[x.empresaId,deliveryId]);
 if(!e||e.comision_modo!==null)return;
 const [r]=await q(c,"SELECT valor FROM configuraciones WHERE empresa_id=? AND sucursal_id=? AND clave='agenda_c09' FOR UPDATE",scope(x));
 const cfg=r?(typeof r.valor==='string'?JSON.parse(r.valor):r.valor):{};
 const mode=cfg.comisionModo??'NINGUNO',value=Number(cfg.comisionValor??0);
 if(!['NINGUNO','FIJO','PORCENTAJE'].includes(mode)||!Number.isFinite(value)||value<0||(mode==='PORCENTAJE'&&value>100)||value>1000000)throw new Error('Configuración de comisión inválida');
 const d=distribution(String(e.tarifa),{comisionModo:mode,comisionValor:value});
 await c.execute('UPDATE entregas SET comision_modo=?,comision_valor=?,comision_admin=?,ganancia_repartidor=? WHERE empresa_id=? AND id=? AND comision_modo IS NULL',[mode,d.value,d.admin,d.driver,x.empresaId,deliveryId]);
}
