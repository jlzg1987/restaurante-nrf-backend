import {exigirLicencia} from '../superadmin/licencias';
import {Router} from 'express';
import {rateLimit} from 'express-rate-limit';
import {z} from 'zod';
import {createHash,randomBytes} from 'node:crypto';
import type {RowDataPacket} from 'mysql2/promise';
import {env} from '../../config/env';
import {publicTrackingUrl} from '../../config/public-links';
import {id} from '../../middlewares/auth';
import {rows,insert} from '../../database/pool';
import {transaction,q,fail,tarifaCobro} from './caja';
import {MARKETPLACE_KEY,marketplaceSchema} from './marketplace-config';
import {vigente,disponible} from './menu-vigencia';
import {open} from './payphone-reservas';
import {quote,MarketplaceQuoteError} from './marketplace-quote';
import {audit} from '../auditoria/service';
import {notify} from './servicio';
import {enabled,fulfill,fiscalContact,fiscalPreflight,fiscalFile} from './marketplace-fulfillment';
export const marketplaceCheckout=Router();
marketplaceCheckout.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
const limit=rateLimit({windowMs:60000,limit:12,standardHeaders:true,legacyHeaders:false});
const text=(n:number)=>z.string().trim().max(n);
const txSchema=z.string().regex(/^NRF[a-f0-9]{29}$/);
const trackingSchema=z.string().regex(/^[a-f0-9]{64}$/);
const input=z.object({clave:z.string().uuid(),empresa_id:id,sucursal_id:id,nombre:text(160).min(2),telefono:text(30).regex(/^\+?[0-9 ()-]{7,30}$/),email:z.string().trim().email().max(254).transform(s=>s.toLowerCase()),modalidad:z.enum(['RETIRO','DELIVERY']),sector_id:z.string().uuid().optional(),direccion:text(500).optional(),referencia:text(500).optional(),ubicacion:z.object({lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180)}).strict().optional(),observaciones:text(1000).optional(),acepta:z.literal(true),fiscal:fiscalContact,items:z.array(z.object({id,cantidad:z.number().int().min(1).max(99),precio_centavos:z.number().int().min(0).max(10000000)}).strict()).min(1).max(30),total_centavos:z.number().int().positive().max(10000000)}).strict().superRefine((d,c)=>{if(d.modalidad==='DELIVERY'&&(!d.direccion||!d.referencia))c.addIssue({code:'custom',path:['direccion'],message:'Ingrese dirección y referencia de entrega'});if(d.modalidad==='RETIRO'&&(d.direccion||d.referencia||d.ubicacion))c.addIssue({code:'custom',path:['direccion'],message:'Retiro no requiere ubicación'});if(d.fiscal.tipoIdentificacion==='07'&&d.total_centavos>5000)c.addIssue({code:'custom',path:['fiscal'],message:'Identifique al cliente para pedidos superiores a $50'});if(d.telefono.replace(/\D/g,'').length<7||d.telefono.replace(/\D/g,'').length>15)c.addIssue({code:'custom',path:['telefono'],message:'Teléfono inválido'});});
function phone(v:string){const n=v.replace(/\D/g,'');return /^0\d{8,9}$/.test(n)?'593'+n.slice(1):n;}
function payment(p:RowDataPacket){return {token:open(String(p.empresa_id),String(p.token_cifrado)),storeId:String(p.store_id),clientTransactionId:String(p.client_tx),amount:Number(p.monto_centavos),amountWithoutTax:Number(p.amount_without_tax),amountWithTax:Number(p.amount_with_tax),tax:Number(p.tax_centavos),currency:'USD',reference:'Pedido NRF '+p.id,expiresAt:Number(p.vence_ms),seguimiento:String(p.seguimiento),pedido:String(p.id)};}
const selectPay='SELECT *,CAST(UNIX_TIMESTAMP(vence)*1000 AS UNSIGNED) vence_ms FROM pedidos_web_marketplace';
marketplaceCheckout.post('/iniciar',limit,async(req,res)=>{
 if(process.env.B03_MARKETPLACE_PAYPHONE_ENABLE!=='1'||!enabled())return fail('Pagos del marketplace aún no habilitados',503);
 const d=input.parse(req.body),hash=createHash('sha256').update(JSON.stringify(d)).digest('hex');
 await exigirLicencia(d.empresa_id,'marketplace');if(d.modalidad==='DELIVERY')await exigirLicencia(d.empresa_id,'delivery');
 const {ambiente,cfg:fiscalConfig}=await fiscalPreflight({empresaId:d.empresa_id,sucursalId:d.sucursal_id,usuarioId:'',miembroId:'',permisos:new Set()});
 // Preserve existing production compliance policy: no deferred CF checkout in production.
 if(d.fiscal.tipoIdentificacion==='07'&&ambiente==='2')return fail('Para compras web en producción, ingrese sus datos de facturación. Consumidor final con revisión previa solo está disponible en pruebas.',400);
 const tarifa=tarifaCobro();
 const data=await transaction(async c=>{
  // Bloquea sucursal para serializar el alta idempotente y verificar su publicación.
  const [branch]=await q(c,'SELECT s.id FROM sucursales s JOIN empresas e ON e.id=s.empresa_id AND e.activo=1 WHERE s.empresa_id=? AND s.id=? AND s.activo=1 FOR UPDATE',[d.empresa_id,d.sucursal_id]);if(!branch)return fail('Restaurante no disponible',404);
  const [old]=await q(c,selectPay+' WHERE clave=? FOR UPDATE',[d.clave]);
  if(old){if(old.solicitud_hash!==hash)return fail('La solicitud cambió. Inicie una nueva compra.');if(old.estado!=='PENDIENTE_PAGO'||Number(old.vence_ms)<=Date.now())return fail('La solicitud ya finalizó o venció. Si pagó, no vuelva a pagar.');return payment(old);}
  const [cfg]=await q(c,'SELECT valor FROM configuraciones WHERE empresa_id=? AND sucursal_id=? AND clave=? FOR UPDATE',[d.empresa_id,d.sucursal_id,MARKETPLACE_KEY]);
  const settings=marketplaceSchema.safeParse(cfg?(typeof cfg.valor==='string'?JSON.parse(cfg.valor):cfg.valor):null);
  if(!settings.success||!settings.data.publicado||!settings.data.acepta_pedidos)return fail('El restaurante no acepta pedidos en este momento');
  const [pp]=await q(c,'SELECT activo,token_cifrado,store_id FROM payphone_empresas WHERE empresa_id=? FOR UPDATE',[d.empresa_id]);if(!pp?.activo)return fail('PayPhone no disponible');
  // Valida credenciales antes de persistir. Nunca se envían secretos por logs.
  open(d.empresa_id,String(pp.token_cifrado));
  const menu=await q(c,`SELECT CAST(mp.id AS CHAR) id,CAST(p.id AS CHAR) plato_id,CAST(mp.estacion_id AS CHAR) estacion_id,p.nombre,mp.precio FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id JOIN platos p ON p.empresa_id=mp.empresa_id AND p.id=mp.plato_id JOIN categorias_menu cat ON cat.empresa_id=p.empresa_id AND cat.id=p.categoria_id LEFT JOIN estaciones e ON e.empresa_id=mp.empresa_id AND e.id=mp.estacion_id AND e.sucursal_id=m.sucursal_id WHERE m.empresa_id=? AND m.sucursal_id=? AND ${vigente('m')} AND ${disponible('m')} AND p.activo=1 AND cat.activo=1 AND (mp.estacion_id IS NULL OR e.activo=1)`,[d.empresa_id,d.sucursal_id]);
  let v:ReturnType<typeof quote>;try{v=quote(settings.data,menu.map(p=>({id:p.id,plato_id:p.plato_id,estacion_id:p.estacion_id,nombre:p.nombre,precio:p.precio})),d,tarifa.porcentajeIva);}catch(e){if(e instanceof MarketplaceQuoteError)return fail(e.message);throw e;}
  const tx='NRF'+randomBytes(15).toString('hex').slice(0,29),seguimiento=randomBytes(32).toString('hex');
  const pid=await insert(c,`INSERT INTO pedidos_web_marketplace(empresa_id,sucursal_id,clave,solicitud_hash,client_tx,seguimiento,nombre_restaurante,nombre_cliente,telefono,telefono_normalizado,email,modalidad,sector_id,sector_nombre,direccion,referencia,ubicacion_lat,ubicacion_lng,observaciones,items,subtotal_centavos,envio_centavos,monto_centavos,amount_without_tax,amount_with_tax,tax_centavos,token_cifrado,store_id,fiscal_datos,vence) VALUES(${Array(29).fill('?').join(',')},UTC_TIMESTAMP(6)+INTERVAL 10 MINUTE)`,[d.empresa_id,d.sucursal_id,d.clave,hash,tx,seguimiento,settings.data.nombre,d.nombre,d.telefono,phone(d.telefono),d.email,d.modalidad,v.sector?.id??null,v.sector?.nombre??null,d.direccion??null,d.referencia??null,d.ubicacion?.lat??null,d.ubicacion?.lng??null,d.observaciones??null,JSON.stringify(v.items),v.subtotal,v.fee,v.amount,v.amountWithoutTax,v.amountWithTax,v.tax,String(pp.token_cifrado),String(pp.store_id),JSON.stringify({...d.fiscal,...tarifa,ambiente,emisorId:fiscalConfig.emisorId,puntoEmisionId:fiscalConfig.puntoEmisionId})]);
  const [p]=await q(c,selectPay+' WHERE id=?',[pid]);if(!p)return fail('No se pudo iniciar pedido',500);return payment(p);
 });res.json({ok:true,data});
});
const paidStates=['PAGADO_PENDIENTE_AUTORIZACION','PAGADO_PENDIENTE_PROCESO','PAGADO','REVISION'];
export async function notifyPaid(pid:string){
 // Payment has already been committed. Notifications/audit may be retried without confirming again.
 await transaction(async c=>{
  const [p]=await q(c,'SELECT id,empresa_id,sucursal_id,estado,client_tx,provider_id,monto_centavos,notificado_en FROM pedidos_web_marketplace WHERE id=? FOR UPDATE',[pid]);
  if(!p||p.notificado_en||!['PAGADO_PENDIENTE_AUTORIZACION','REVISION'].includes(p.estado))return;
  const x={empresaId:String(p.empresa_id),sucursalId:String(p.sucursal_id)},review=p.estado==='REVISION';
  await audit(c,{...x,miembroId:null},'CONFIRMAR_PAYPHONE','pedidos_web_marketplace',pid,null,{estado:p.estado,clientTxId:p.client_tx,providerId:p.provider_id});
  // Exception alert for the cashier/admin; no command is sent to kitchen.
  await notify(c,x,'PEDIDO_WEB_REVISION',`Pedido web #${pid} · ${review?'Requiere revisión del pago':'Pago anterior a B03.4; requiere conciliación'} · $${(Number(p.monto_centavos)/100).toFixed(2)}`,['caja.leer','empresa.editar']);
  await c.execute('UPDATE pedidos_web_marketplace SET notificado_en=UTC_TIMESTAMP(6) WHERE id=?',[pid]);
 });
}
export async function mail(p:RowDataPacket){
 if(p.correo_enviado_en)return 'ENVIADO';if(!env.RESEND_API_KEY||!env.MAIL_FROM)return 'PENDIENTE';
 // Claim the email attempt in its own transaction; a mail failure cannot roll back payment.
 const claimed=await transaction(async c=>{const [r]=await q(c,'SELECT correo_enviado_en,correo_ultimo_intento,correo_ultimo_intento>UTC_TIMESTAMP(6)-INTERVAL 60 SECOND reciente FROM pedidos_web_marketplace WHERE id=? FOR UPDATE',[String(p.id)]);if(!r||r.correo_enviado_en||Number(r.reciente)===1)return false;await c.execute('UPDATE pedidos_web_marketplace SET correo_ultimo_intento=UTC_TIMESTAMP(6) WHERE id=?',[String(p.id)]);return true;});if(!claimed)return 'PENDIENTE';
 try{
  const link=publicTrackingUrl(String(p.seguimiento));
  const items=typeof p.items==='string'?JSON.parse(p.items):p.items;const usd=(n:unknown)=>'$'+(Number(n)/100).toFixed(2);
  const state=p.estado==='REVISION'?'El pago requiere revisión del restaurante. No vuelva a pagar.':p.estado==='PAGADO_PENDIENTE_AUTORIZACION'?'Recibimos tu pago. El pedido corresponde a una versión anterior y requiere conciliación. No vuelvas a pagar.':'Recibimos tu pago. El registro del pedido es automático; consulta el estado y comprobante en el enlace privado. No vuelvas a pagar.';
  const body=`Hola ${p.nombre_cliente},\n\nPedido #${p.id} · ${p.nombre_restaurante}\n${state}\nReferencia PayPhone: ${p.provider_id||'Pendiente'}\n\n${items.map((i:{nombre:string;cantidad:number;precio_centavos:number})=>`${i.cantidad} × ${i.nombre}: ${usd(i.cantidad*i.precio_centavos)}`).join('\n')}\n\nConsumo: ${usd(p.subtotal_centavos)}\nEnvío: ${usd(p.envio_centavos)}\nTotal del pedido: ${usd(p.monto_centavos)}\nModalidad: ${p.modalidad==='RETIRO'?'Retiro en local':'Delivery'}\n\nConsulta el estado de tu pedido (enlace privado):\n${link}\n\nRestaurante NRF · Netcomp RF`;
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'nrf-marketplace-'+p.client_tx},body:JSON.stringify({from:env.MAIL_FROM,to:[p.email],subject:`Pedido #${p.id} | Restaurante NRF`,text:body}),signal:AbortSignal.timeout(8000),redirect:'error'});if(!r.ok){console.error('Correo marketplace pendiente; Resend HTTP',r.status);return 'PENDIENTE';}
  await transaction(async c=>{await c.execute('UPDATE pedidos_web_marketplace SET correo_enviado_en=UTC_TIMESTAMP(6) WHERE id=?',[String(p.id)]);});return 'ENVIADO';
 }catch{return 'PENDIENTE';}
}
marketplaceCheckout.post('/confirmar',limit,async(req,res)=>{
 const d=z.object({id:z.coerce.number().int().positive().safe(),clientTxId:txSchema}).strict().parse(req.body);
 const data=await transaction(async c=>{
  const [p]=await q(c,selectPay+' WHERE client_tx=? FOR UPDATE',[d.clientTxId]);if(!p)return fail('Pago no encontrado',404);
  if(paidStates.includes(p.estado)){if(String(p.provider_id)!==String(d.id))return fail('Identificador de pago no coincide',409);return p;}
  const x={empresaId:String(p.empresa_id),sucursalId:String(p.sucursal_id)};
  const r=await fetch('https://paymentbox.payphonetodoesposible.com/api/confirm',{method:'POST',headers:{Authorization:'Bearer '+open(x.empresaId,String(p.token_cifrado)),'Content-Type':'application/json'},body:JSON.stringify(d),signal:AbortSignal.timeout(15000),redirect:'error'});if(!r.ok)return fail('No se pudo confirmar el pago. Si pagó, no vuelva a pagar.',502);
  const v=await r.json();const matching=String(v.transactionId)===String(d.id)&&String(v.clientTransactionId??v.clientTxId)===d.clientTxId;
  if(Number(v.statusCode)!==3||v.transactionStatus!=='Approved'){
   if(Number(v.statusCode)===2&&matching){await c.execute("UPDATE pedidos_web_marketplace SET estado='NO_CONFIRMADO' WHERE id=?",[String(p.id)]);return {...p,estado:'NO_CONFIRMADO'} as RowDataPacket;}
   return p;
  }
  if(!matching)return fail('Identificadores no coinciden; requiere conciliación. No vuelva a pagar.',409);
  const actual=Number(v.amount);const valid=Number.isSafeInteger(actual)&&actual>=0&&actual<=4294967295;
  const reason=!valid||actual!==Number(p.monto_centavos)||v.currency!=='USD'?'Monto o moneda no coinciden':Number(p.vence_ms)<=Date.now()?'Pago posterior al vencimiento':null;
  const state=reason?'REVISION':p.fiscal_datos?'PAGADO_PENDIENTE_PROCESO':'PAGADO_PENDIENTE_AUTORIZACION';
  await c.execute('UPDATE pedidos_web_marketplace SET estado=?,provider_id=?,card_type=?,authorization_code=?,monto_confirmado_centavos=?,motivo_revision=?,confirmado_en=UTC_TIMESTAMP(6) WHERE id=?',[state,String(d.id),String(v.cardType||'').slice(0,30),String(v.authorizationCode||'').slice(0,80)||null,valid?actual:null,reason,String(p.id)]);
  return {...p,estado:state,provider_id:String(d.id)} as RowDataPacket;
 });
 let current=data;let correo='NO_APLICA';if(paidStates.includes(data.estado)){try{if(data.estado==='PAGADO_PENDIENTE_PROCESO')await fulfill(String(data.id));else await notifyPaid(String(data.id));const [fresh]=await rows(selectPay+' WHERE id=?',[String(data.id)]);if(fresh)current=fresh;}catch{console.error('Procesamiento de pedido web pendiente');}try{correo=await mail(current);}catch{correo='PENDIENTE';}}
 res.json({ok:true,data:{estado:current.estado,pedido:String(current.id),correo,total_centavos:Number(current.monto_centavos),referencia_pago:current.provider_id?String(current.provider_id):null}});
});
marketplaceCheckout.post('/seguimiento',rateLimit({windowMs:60000,limit:60,standardHeaders:true,legacyHeaders:false}),async(req,res)=>{
 const d=z.object({token:trackingSchema}).strict().parse(req.body);const [p]=await rows(`SELECT w.id,w.nombre_restaurante,w.estado,w.modalidad,w.subtotal_centavos,w.envio_centavos,w.monto_centavos,w.items,w.vence>UTC_TIMESTAMP(6) vigente,w.provider_id,w.authorization_code,w.confirmado_en,w.pedido_operativo_id,w.cuenta_id,w.error_fiscal,w.error_operativo,JSON_UNQUOTE(JSON_EXTRACT(w.fiscal_datos,'$.tipoIdentificacion')) tipo_fiscal,p.estado estado_operativo,e.estado estado_entrega,(SELECT COUNT(*) FROM pedidos_items i WHERE i.empresa_id=w.empresa_id AND i.pedido_id=w.pedido_operativo_id AND i.estado NOT IN ('LISTO','ENTREGADO','CANCELADO')) pendientes,(SELECT f.estado FROM documentos_fiscales f WHERE f.empresa_id=w.empresa_id AND f.cuenta_id=w.cuenta_id AND f.tipo='01' ORDER BY f.id DESC LIMIT 1) fiscal_estado FROM pedidos_web_marketplace w LEFT JOIN pedidos p ON p.empresa_id=w.empresa_id AND p.sucursal_id=w.sucursal_id AND p.id=w.pedido_operativo_id LEFT JOIN entregas e ON e.empresa_id=w.empresa_id AND e.pedido_id=w.pedido_operativo_id WHERE w.seguimiento=?`,[d.token]);if(!p){
  const [local]=await rows(`SELECT p.id,p.empresa_id,p.tipo,p.estado,p.canal,e.nombre restaurante,t.estado estado_entrega,COALESCE(t.tarifa,0) tarifa,a.id cuenta_id,a.estado cuenta_estado,f.estado fiscal_estado,JSON_UNQUOTE(JSON_EXTRACT(f.datos_snapshot,'$.payload.cliente.tipoIdentificacion')) tipo_fiscal,JSON_UNQUOTE(JSON_EXTRACT(f.datos_snapshot,'$.revision')) revision_fiscal,(SELECT COUNT(*) FROM pedidos_items i WHERE i.empresa_id=p.empresa_id AND i.pedido_id=p.id AND i.estado NOT IN ('LISTO','ENTREGADO','CANCELADO')) pendientes,(SELECT COALESCE(SUM(subtotal-descuento+impuesto),0) FROM cuentas_items WHERE empresa_id=a.empresa_id AND cuenta_id=a.id) subtotal FROM pedidos p JOIN empresas e ON e.id=p.empresa_id JOIN cuentas a ON a.empresa_id=p.empresa_id AND a.sucursal_id=p.sucursal_id AND a.pedido_id=p.id LEFT JOIN entregas t ON t.empresa_id=p.empresa_id AND t.pedido_id=p.id LEFT JOIN documentos_fiscales f ON f.empresa_id=a.empresa_id AND f.cuenta_id=a.id AND f.tipo='01' AND f.id=(SELECT MAX(ff.id) FROM documentos_fiscales ff WHERE ff.empresa_id=a.empresa_id AND ff.cuenta_id=a.id AND ff.tipo='01') WHERE p.seguimiento_local=? AND p.canal<>'WEB' AND p.tipo IN ('RETIRO','DELIVERY')`,[d.token]);
  if(!local)return fail('Pedido no encontrado',404);
  const items=await rows(`SELECT i.nombre_snapshot nombre,ci.cantidad,i.precio_unitario,ci.subtotal-ci.descuento+ci.impuesto importe FROM cuentas_items ci JOIN pedidos_items i ON i.empresa_id=ci.empresa_id AND i.id=ci.item_id WHERE ci.empresa_id=? AND ci.cuenta_id=? AND i.pedido_id=? ORDER BY i.id`,[String(local.empresa_id),String(local.cuenta_id),String(local.id)]);
  let estado='RECIBIDO';
  if(local.estado==='CANCELADO'||local.estado_entrega==='CANCELADO'||local.cuenta_estado==='ANULADA')estado='CANCELADO';
  else if(local.estado_entrega==='ENTREGADO')estado='ENTREGADO';
  else if(local.tipo==='DELIVERY'&&local.estado_entrega==='EN_CAMINO')estado='EN_CAMINO';
  else if(local.estado_entrega==='LISTO'||Number(local.pendientes)===0)estado='LISTO';
  else if(local.estado==='EN_PROCESO')estado='EN_PREPARACION';
  const cents=(v:unknown)=>Math.round(Number(v||0)*100);
  const pagado=local.cuenta_estado==='PAGADA'&&estado!=='CANCELADO';
  const pagos=pagado?await rows("SELECT metodo,SUM(monto) monto,MAX(creado_en) fecha FROM pagos WHERE empresa_id=? AND cuenta_id=? AND estado='CONFIRMADO' GROUP BY metodo ORDER BY metodo",[String(local.empresa_id),String(local.cuenta_id)]):[];
  const mostrarFactura=pagado&&['04','05','06','08'].includes(String(local.tipo_fiscal))&&local.revision_fiscal!=='PENDIENTE_REVISION';
  const fechas=pagos.map(r=>r.fecha).filter(Boolean).sort((a,b)=>new Date(String(a)).getTime()-new Date(String(b)).getTime());
  return res.json({ok:true,data:{origen:'LOCAL',pedido:String(local.id),restaurante:local.restaurante,estado,modalidad:local.tipo,subtotal_centavos:cents(local.subtotal),envio_centavos:cents(local.tarifa),monto_centavos:cents(Number(local.subtotal)+Number(local.tarifa)),pagado,referencia_pago:null,autorizacion_pago:null,confirmado_en:fechas.length?fechas[fechas.length-1]:null,pagos:pagos.map(r=>({metodo:String(r.metodo),monto_centavos:cents(r.monto)})),mostrar_factura:mostrarFactura,fiscal_estado:mostrarFactura?String(local.fiscal_estado||'PENDIENTE'):'NO_DISPONIBLE',items:items.map(i=>({nombre:i.nombre,cantidad:Number(i.cantidad),precio_centavos:cents(i.precio_unitario),importe_centavos:cents(i.importe)}))}});
 }
 const items=typeof p.items==='string'?JSON.parse(p.items):p.items;
 let estado=String(p.estado);if(estado==='PENDIENTE_PAGO'&&!Number(p.vigente))estado='VENCIDO_SIN_CONFIRMAR';if(estado==='PAGADO'){if(p.estado_entrega==='ENTREGADO')estado='ENTREGADO';else if(p.estado_entrega==='EN_CAMINO')estado='EN_CAMINO';else if(p.estado_operativo==='CANCELADO'||p.estado_entrega==='CANCELADO')estado='REVISION';else if(p.estado_entrega==='LISTO'||Number(p.pendientes)===0)estado='LISTO';else if(p.estado_operativo==='EN_PROCESO')estado='EN_PREPARACION';}
 res.json({ok:true,data:{pedido:String(p.id),restaurante:p.nombre_restaurante,estado,modalidad:p.modalidad,subtotal_centavos:Number(p.subtotal_centavos),envio_centavos:Number(p.envio_centavos),monto_centavos:Number(p.monto_centavos),pagado:p.estado==='PAGADO'||p.estado==='PAGADO_PENDIENTE_PROCESO'||p.estado==='PAGADO_PENDIENTE_AUTORIZACION',referencia_pago:p.provider_id?String(p.provider_id):null,autorizacion_pago:p.authorization_code||null,confirmado_en:p.confirmado_en||null,mostrar_factura: p.tipo_fiscal!== '07' && p.tipo_fiscal!=null || p.fiscal_estado==='AUTORIZADO',fiscal_estado:p.tipo_fiscal==='07'&&p.fiscal_estado!=='AUTORIZADO'?'NO_DISPONIBLE':p.fiscal_estado|| (p.cuenta_id?'PENDIENTE':'NO_DISPONIBLE'),items:items.map((i:{nombre:string;cantidad:number;precio_centavos:number})=>({nombre:i.nombre,cantidad:i.cantidad,precio_centavos:i.precio_centavos}))}});
});
marketplaceCheckout.post('/factura',limit,async(req,res)=>{
 const d=z.object({token:trackingSchema,tipo:z.enum(['ride','xml-autorizado'])}).strict().parse(req.body);const [web]=await rows("SELECT empresa_id,sucursal_id,cuenta_id,id FROM pedidos_web_marketplace WHERE seguimiento=? AND estado='PAGADO' AND cuenta_id IS NOT NULL",[d.token]);
 const [local]=web?[]:await rows(`SELECT p.empresa_id,p.sucursal_id,a.id cuenta_id,p.id FROM pedidos p JOIN cuentas a ON a.empresa_id=p.empresa_id AND a.sucursal_id=p.sucursal_id AND a.pedido_id=p.id JOIN documentos_fiscales f ON f.empresa_id=a.empresa_id AND f.cuenta_id=a.id AND f.tipo='01' AND f.id=(SELECT MAX(ff.id) FROM documentos_fiscales ff WHERE ff.empresa_id=a.empresa_id AND ff.cuenta_id=a.id AND ff.tipo='01') LEFT JOIN entregas t ON t.empresa_id=p.empresa_id AND t.pedido_id=p.id WHERE p.seguimiento_local=? AND p.canal<>'WEB' AND p.tipo IN ('RETIRO','DELIVERY') AND p.estado<>'CANCELADO' AND (t.estado IS NULL OR t.estado<>'CANCELADO') AND a.estado='PAGADA' AND f.estado='AUTORIZADO' AND JSON_UNQUOTE(JSON_EXTRACT(f.datos_snapshot,'$.payload.cliente.tipoIdentificacion')) IN ('04','05','06','08') AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(f.datos_snapshot,'$.revision')),'')<>'PENDIENTE_REVISION'`,[d.token]);
 const p=web||local;if(!p)return fail('Factura no disponible',404);
 const file=await fiscalFile(p,d.tipo,Boolean(local));res.set('Content-Type',d.tipo==='ride'?'application/pdf':'application/xml');res.set('Content-Disposition',`attachment; filename="pedido-${p.id}.${d.tipo==='ride'?'pdf':'xml'}"`);res.send(file);
});
