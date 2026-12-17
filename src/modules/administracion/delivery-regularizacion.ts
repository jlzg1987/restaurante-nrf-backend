import {Router} from 'express';
import {z} from 'zod';
import {id,requirePermission} from '../../middlewares/auth';
import {rows} from '../../database/pool';
import {transaction,q,scope,fail} from './caja';
import {audit} from '../auditoria/service';
import {distribution} from './delivery-distribution';
export const deliveryRegularizacion=Router();
const manage=['empresa.editar','agenda.configurar','delivery.gestionar','usuarios.leer'].map(requirePermission);
const base=` FROM entregas e JOIN pedidos p ON p.empresa_id=e.empresa_id AND p.id=e.pedido_id
 JOIN miembros m ON m.empresa_id=e.empresa_id AND m.id=e.repartidor_id JOIN usuarios u ON u.id=m.usuario_id
 LEFT JOIN pedidos_web_marketplace w ON w.empresa_id=p.empresa_id AND w.sucursal_id=p.sucursal_id AND w.pedido_operativo_id=p.id
 WHERE p.empresa_id=? AND p.sucursal_id=? AND p.tipo='DELIVERY' AND e.estado='ENTREGADO'
 AND e.comision_modo IS NULL AND e.comision_valor IS NULL AND e.comision_admin IS NULL AND e.ganancia_repartidor IS NULL`;
const fields='CAST(e.id AS CHAR) id,CAST(p.id AS CHAR) pedido_id,CAST(w.id AS CHAR) pedido_web_id,u.nombre repartidor,e.tarifa,e.actualizado_en';
const input=z.object({ids:z.array(id).min(1).max(100).refine(a=>new Set(a).size===a.length),comisionModo:z.enum(['NINGUNO','FIJO','PORCENTAJE']),comisionValor:z.number().min(0).max(1000000).multipleOf(0.01),confirmar:z.boolean()}).strict().refine(d=>d.comisionModo!=='PORCENTAJE'||d.comisionValor<=100,'Porcentaje máximo 100');
deliveryRegularizacion.get('/',...manage,async(req,res)=>{
 const x=req.ctx!;const [count]=await rows('SELECT COUNT(*) total'+base,scope(x));
 const data=await rows('SELECT '+fields+base+' ORDER BY e.id LIMIT 100',scope(x));
 res.json({ok:true,data,total:Number(count?.total||0)});
});
deliveryRegularizacion.post('/',...manage,async(req,res)=>{
 const x=req.ctx!,d=input.parse(req.body);const value=d.comisionModo==='NINGUNO'?0:d.comisionValor;
 const result=await transaction(async c=>{
  const data=await q(c,'SELECT '+fields+base+' AND e.id IN ('+d.ids.map(()=>'?').join(',')+') ORDER BY e.id FOR UPDATE',[...scope(x),...d.ids]);
  if(data.length!==d.ids.length)return fail('Una entrega ya fue valorada o no pertenece a esta sucursal. Actualice la lista.');
  const calculated=data.map(e=>{const r=distribution(String(e.tarifa),{comisionModo:d.comisionModo,comisionValor:value});return {id:String(e.id),admin:r.admin,driver:r.driver};});
  if(d.confirmar)for(const r of calculated){
   await c.execute('UPDATE entregas SET comision_modo=?,comision_valor=?,comision_admin=?,ganancia_repartidor=?,actualizado_en=actualizado_en WHERE empresa_id=? AND id=? AND comision_modo IS NULL',[d.comisionModo,value,r.admin,r.driver,x.empresaId,r.id]);
   await audit(c,x,'REGULARIZAR_GANANCIA','entregas',r.id,null,{comision_modo:d.comisionModo,comision_valor:value,comision_admin:r.admin,ganancia_repartidor:r.driver});
  }
  return calculated;
 });res.json({ok:true,data:result,aplicado:d.confirmar});
});
