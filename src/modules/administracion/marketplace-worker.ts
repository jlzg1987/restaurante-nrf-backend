import {rows} from '../../database/pool';
import {transaction,q} from './caja';
import {enabled,fulfill,fiscalize} from './marketplace-fulfillment';
import {mail,notifyPaid} from './marketplace-checkout';
import {env} from '../../config/env';
import {publicTrackingUrl} from '../../config/public-links';
import type {RowDataPacket} from 'mysql2/promise';
async function fiscalMail(p:RowDataPacket){
 if(!env.RESEND_API_KEY||!env.MAIL_FROM||p.fiscal_correo_enviado_en)return;
 const pid=String(p.id);
 const claim=await transaction(async c=>{const [r]=await q(c,'SELECT fiscal_correo_enviado_en,fiscal_correo_intento>UTC_TIMESTAMP(6)-INTERVAL 60 SECOND reciente FROM pedidos_web_marketplace WHERE id=? FOR UPDATE',[pid]);if(!r||r.fiscal_correo_enviado_en||Number(r.reciente))return false;await c.execute('UPDATE pedidos_web_marketplace SET fiscal_correo_intento=UTC_TIMESTAMP(6) WHERE id=?',[pid]);return true;});if(!claim)return;
 try{const link=publicTrackingUrl(String(p.seguimiento));
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'nrf-marketplace-fiscal-'+p.client_tx},body:JSON.stringify({from:env.MAIL_FROM,to:[p.email],subject:`Factura autorizada · Pedido #${pid} | Restaurante NRF`,text:`Hola ${p.nombre_cliente},\n\nLa factura de tu pedido #${pid} en ${p.nombre_restaurante} está autorizada.\n\nPuedes descargar el RIDE (PDF) y XML autorizado desde tu enlace privado:\n${link}\n\nRestaurante NRF · Netcomp RF`}),signal:AbortSignal.timeout(8000),redirect:'error'});if(!r.ok){console.error('Correo fiscal marketplace pendiente; Resend HTTP',r.status);return;}await transaction(c=>c.execute('UPDATE pedidos_web_marketplace SET fiscal_correo_enviado_en=UTC_TIMESTAMP(6) WHERE id=?',[pid]));
 }catch{console.error('Correo fiscal marketplace pendiente',pid);}
}
// Persistent recovery after a committed PayPhone confirmation. Does not infer or approve a payment.
// Separate lanes keep SRI/network latency from delaying kitchen orders.
export function startMarketplaceWorker(){
 let closed=false;
 function lane(period:number,work:()=>Promise<void>){let running=false;const tick=async()=>{if(closed||running||!enabled())return;running=true;try{await work();}catch(e){console.error('B03.4 worker',e instanceof Error?e.name:'Error');}finally{running=false;}};const t=setInterval(()=>void tick(),period);t.unref();void tick();return t;}
 const operational=lane(8000,async()=>{const batch=await rows("SELECT id FROM pedidos_web_marketplace WHERE estado='PAGADO_PENDIENTE_PROCESO' AND EXISTS(SELECT 1 FROM empresas e WHERE e.id=pedidos_web_marketplace.empresa_id AND e.activo=1) AND fiscal_datos IS NOT NULL AND (proceso_intento IS NULL OR proceso_intento<UTC_TIMESTAMP(6)-INTERVAL 60 SECOND) ORDER BY id LIMIT 20");for(const p of batch){if(closed)break;await fulfill(String(p.id));}const review=await rows("SELECT id FROM pedidos_web_marketplace WHERE estado='REVISION' AND fiscal_datos IS NOT NULL AND notificado_en IS NULL ORDER BY id LIMIT 20");for(const p of review){if(closed)break;await notifyPaid(String(p.id));}});
 const fiscal=lane(10000,async()=>{const batch=await rows(`SELECT w.* FROM pedidos_web_marketplace w WHERE w.estado='PAGADO' AND w.fiscal_datos IS NOT NULL AND w.cuenta_id IS NOT NULL AND (w.fiscal_intento IS NULL OR w.fiscal_intento<UTC_TIMESTAMP(6)-INTERVAL 10 MINUTE) AND NOT EXISTS(SELECT 1 FROM documentos_fiscales f WHERE f.empresa_id=w.empresa_id AND f.cuenta_id=w.cuenta_id AND f.tipo='01' AND (f.estado IN ('AUTORIZADO','RECHAZADO','ANULADO') OR JSON_UNQUOTE(JSON_EXTRACT(f.datos_snapshot,'$.revision'))='PENDIENTE_REVISION')) ORDER BY COALESCE(w.fiscal_intento,'1970-01-01'),w.id LIMIT 3`);for(const p of batch){if(closed)break;await fiscalize(p);}});
 const emails=lane(20000,async()=>{if(!env.RESEND_API_KEY||!env.MAIL_FROM)return;const batch=await rows("SELECT * FROM pedidos_web_marketplace WHERE estado IN ('PAGADO','PAGADO_PENDIENTE_PROCESO','REVISION') AND fiscal_datos IS NOT NULL AND correo_enviado_en IS NULL AND (correo_ultimo_intento IS NULL OR correo_ultimo_intento<UTC_TIMESTAMP(6)-INTERVAL 60 SECOND) ORDER BY COALESCE(correo_ultimo_intento,'1970-01-01'),id LIMIT 5");for(const p of batch){if(closed)break;await mail(p);}const authorized=await rows(`SELECT w.* FROM pedidos_web_marketplace w WHERE w.estado='PAGADO' AND w.fiscal_datos IS NOT NULL AND w.fiscal_correo_enviado_en IS NULL AND (w.fiscal_correo_intento IS NULL OR w.fiscal_correo_intento<UTC_TIMESTAMP(6)-INTERVAL 60 SECOND) AND EXISTS(SELECT 1 FROM documentos_fiscales f WHERE f.empresa_id=w.empresa_id AND f.cuenta_id=w.cuenta_id AND f.tipo='01' AND f.estado='AUTORIZADO') ORDER BY COALESCE(w.fiscal_correo_intento,'1970-01-01'),w.id LIMIT 5`);for(const p of authorized){if(closed)break;await fiscalMail(p);}});
 return ()=>{closed=true;[operational,fiscal,emails].forEach(clearInterval);};
}
