import {Router} from 'express';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {z} from 'zod';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import rateLimit from 'express-rate-limit';
import {rows,transaction,insert} from '../../database/pool';
import {catalogo} from './planes';
import {HttpError} from '../../shared/errors';
import {authenticate,tenant,requirePermission,id} from '../../middlewares/auth';
const fail=(status:number,message:string):never=>{throw new HttpError(status,message);};
const key=()=>{const k=process.env.SAAS_PAYPHONE_CONFIG_KEY||'';if(!/^[a-f0-9]{64}$/i.test(k))return fail(503,'Configure SAAS_PAYPHONE_CONFIG_KEY');return Buffer.from(k,'hex');};
const aad=Buffer.from('nrf:saas:payphone:v1');
function seal(value:string){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(),iv);c.setAAD(aad);const enc=Buffer.concat([c.update(value),c.final()]);return [iv,c.getAuthTag(),enc].map(x=>x.toString('base64')).join('.');}
function open(value:string){const [iv,tag,enc]=value.split('.').map(x=>Buffer.from(x,'base64'));const d=createDecipheriv('aes-256-gcm',key(),iv!);d.setAAD(aad);d.setAuthTag(tag!);return Buffer.concat([d.update(enc!),d.final()]).toString();}
const q=async(c:PoolConnection,sql:string,p:(string|number|null)[]=[])=> (await c.execute<RowDataPacket[]>(sql,p))[0];
const json=(x:unknown)=>typeof x==='string'?x:JSON.stringify(x);
const txSchema=z.string().regex(/^SAAS[a-f0-9]{28}$/);
const period=z.enum(['MENSUAL','ANUAL']);
const noCache=(_req:unknown,res:import('express').Response,next:import('express').NextFunction)=>{res.set('Cache-Control','no-store');next();};
export const saasPayphoneAdmin=Router();saasPayphoneAdmin.use(noCache);
saasPayphoneAdmin.get('/',async(_req,res)=>{const [r]=await rows('SELECT store_id,activo,iva FROM saas_payphone_config WHERE id=1');res.json({ok:true,data:{configurado:!!r,storeId:r?.store_id||'',activo:!!Number(r?.activo),iva:r?Number(r.iva):null}});});
saasPayphoneAdmin.put('/',async(req,res)=>{
 const b=z.object({storeId:z.string().trim().min(1).max(200),token:z.string().trim().min(10).max(4096).optional(),activo:z.boolean(),iva:z.number().min(0).max(100).refine(v=>Math.abs(v*100-Math.round(v*100))<1e-7)}).strict().parse(req.body);
 await transaction(async c=>{const [old]=await q(c,'SELECT * FROM saas_payphone_config WHERE id=1 FOR UPDATE');if(!b.token&&(!old||old.store_id!==b.storeId))fail(400,'Ingrese el token de la aplicación SaaS');const token=b.token?seal(b.token):String(old!.token_cifrado);open(token);await c.execute('INSERT INTO saas_payphone_config(id,store_id,token_cifrado,activo,iva) VALUES(1,?,?,?,?) ON DUPLICATE KEY UPDATE store_id=VALUES(store_id),token_cifrado=VALUES(token_cifrado),activo=VALUES(activo),iva=VALUES(iva)',[b.storeId,token,b.activo?1:0,b.iva]);await c.execute('INSERT INTO saas_auditoria(administrador_id,accion,detalle) VALUES(?,?,?)',[res.locals.actor,'payphone_saas.configurar',JSON.stringify({storeId:b.storeId,activo:b.activo,iva:b.iva,token_actualizado:!!b.token})]);});res.json({ok:true});
});
const safeFields='p.client_tx,p.estado,p.monto_centavos,p.iva_centavos,p.periodicidad,p.provider_id,p.callback_id,p.autorizacion,p.detalle,p.creado_en,p.vence,p.confirmado_en,p.aplicado_en,JSON_UNQUOTE(JSON_EXTRACT(p.plan_snapshot,\'$.nombre\')) plan';
saasPayphoneAdmin.get('/pagos',async(req,res)=>{const page=z.coerce.number().int().min(1).max(100000).default(1).parse(req.query.pagina);const data=await rows(`SELECT ${safeFields},e.nombre empresa FROM saas_payphone_pagos p JOIN empresas e ON e.id=p.empresa_id ORDER BY p.creado_en DESC,p.client_tx LIMIT 21 OFFSET ?`,[(page-1)*20]);res.json({ok:true,data:data.slice(0,20),mas:data.length>20});});
export const saasPayphoneTenant=Router();saasPayphoneTenant.use(noCache,authenticate,tenant,requirePermission('empresa.editar'));
saasPayphoneTenant.get('/opciones',async(req,res)=>{
 const e=req.ctx!.empresaId;
 const [company]=await rows('SELECT es_demo FROM empresas WHERE id=?',[e]);
 if(Number(company?.es_demo)){res.json({ok:true,data:{es_demo:true,activo:false,planes:[],renovacion:false,anual_anticipado:false,oferta_anual_actual:null,plan_actual:null,periodicidad_actual:null}});return;}
 const [cfg]=await rows('SELECT activo,iva FROM saas_payphone_config WHERE id=1');
 const [s]=await rows("SELECT CAST(id AS CHAR) id,CAST(plan_id AS CHAR) plan_id,periodicidad,precio,moneda,plan_snapshot,CASE WHEN estado='CANCELADA' THEN estado WHEN vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE estado END estado FROM saas_suscripciones WHERE empresa_id=?",[e]);
 const planes:Record<string,unknown>[]=await rows("SELECT CAST(id AS CHAR) id,nombre,descripcion,precio_mensual,precio_anual,max_sucursales,max_usuarios,max_mesas,(SELECT GROUP_CONCAT(modulo ORDER BY modulo SEPARATOR ',') FROM saas_plan_modulos WHERE plan_id=saas_planes.id) modulos_csv FROM saas_planes WHERE activo=1 AND visible=1 AND moneda='USD' ORDER BY CASE codigo WHEN 'BASICO' THEN 1 WHEN 'PROFESIONAL' THEN 2 WHEN 'PREMIUM' THEN 3 ELSE 4 END,nombre");
 const renovacion=s?.estado==='ACTIVA';
 const anualAnticipado=renovacion&&s.periodicidad==='MENSUAL';
 // Preserve the contracted snapshot for ordinary renewals; annual conversion uses the published catalog.
 const ofertaAnual=anualAnticipado?planes.find(p=>String(p.id)===String(s.plan_id)):undefined;
 const ofertaAnualCatalogo=ofertaAnual?{...ofertaAnual}:null;
 if(renovacion){
  const snap=typeof s.plan_snapshot==='string'?JSON.parse(s.plan_snapshot):s.plan_snapshot;
  let actual=planes.find(p=>String(p.id)===String(s.plan_id));
  if(!actual){actual={id:String(s.plan_id),nombre:snap.nombre,descripcion:null,precio_mensual:null,precio_anual:null};planes.push(actual);}
  // La renovación conserva las prestaciones del contrato, no las del catálogo actualizado.
  actual.max_sucursales=snap.max_sucursales;
  actual.max_usuarios=snap.max_usuarios;
  actual.max_mesas=snap.max_mesas;
  actual.modulos_csv=Array.isArray(snap.modulos)?snap.modulos.join(','):'';
  actual.descripcion=null;
  if(s.periodicidad==='MENSUAL')actual.precio_mensual=s.precio;
  if(s.periodicidad==='ANUAL')actual.precio_anual=s.precio;
 }
 const presentar=({modulos_csv,...p}:RowDataPacket|Record<string,unknown>)=>({...p,modulos:String(modulos_csv??'').split(',').filter(Boolean).map(codigo=>({codigo,nombre:catalogo.find(m=>m.codigo===codigo)?.nombre??codigo}))});
 res.json({ok:true,data:{activo:!!Number(cfg?.activo),planes:planes.map(p=>presentar(p)),renovacion,anual_anticipado:!!anualAnticipado,oferta_anual_actual:ofertaAnualCatalogo?presentar(ofertaAnualCatalogo):null,plan_actual:s?.plan_id??null,periodicidad_actual:s?.periodicidad??null}});
});
saasPayphoneTenant.get('/pagos',async(req,res)=>{res.json({ok:true,data:await rows(`SELECT ${safeFields} FROM saas_payphone_pagos p WHERE empresa_id=? ORDER BY creado_en DESC LIMIT 30`,[req.ctx!.empresaId])});});
saasPayphoneTenant.post('/iniciar',async(req,res)=>{
 const b=z.object({plan_id:id,periodicidad:period,acepta:z.literal(true),total_centavos:z.number().int().positive().max(100000000)}).strict().parse(req.body),x=req.ctx!;
 const data=await transaction(async c=>{
  const [e]=await q(c,'SELECT activo,es_demo FROM empresas WHERE id=? FOR UPDATE',[x.empresaId]);if(!Number(e?.activo))fail(403,'Empresa no disponible');
  if(Number(e?.es_demo))fail(409,'Las empresas demo no requieren pago de suscripción.');
  const [cfg]=await q(c,'SELECT * FROM saas_payphone_config WHERE id=1');if(!Number(cfg?.activo))return fail(409,'PayPhone SaaS no habilitado');
  const pending=await q(c,"SELECT client_tx FROM saas_payphone_pagos WHERE empresa_id=? AND ((estado='PENDIENTE' AND (vence>UTC_TIMESTAMP(6) OR callback_id IS NOT NULL)) OR estado IN ('CONFIRMADO','REVISION')) LIMIT 1",[x.empresaId]);if(pending.length)fail(409,'Existe un pago pendiente o en revisión. Consulte su historial antes de pagar nuevamente.');
  const [s]=await q(c,"SELECT *,CASE WHEN estado='CANCELADA' THEN estado WHEN vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE estado END efectivo FROM saas_suscripciones WHERE empresa_id=? FOR UPDATE",[x.empresaId]);
  let precio:string,snapshot:string;
  const anualAnticipado=s?.efectivo==='ACTIVA'&&s.periodicidad==='MENSUAL'&&b.periodicidad==='ANUAL';
  if(s?.efectivo==='ACTIVA'&&!anualAnticipado){
   if(String(s.plan_id)!==b.plan_id||s.periodicidad!==b.periodicidad)fail(409,'El cambio de plan requiere terminar el período activo, salvo la contratación anual desde un plan mensual. No se realizan prorrateos.');
   if(s.moneda!=='USD')fail(409,'Moneda no admitida');precio=String(s.precio);snapshot=json(s.plan_snapshot);
  }else{
   const [p]=await q(c,'SELECT * FROM saas_planes WHERE id=? AND activo=1 AND visible=1 FOR UPDATE',[b.plan_id]);if(!p||p.moneda!=='USD')return fail(409,'Plan no disponible');
   const v=b.periodicidad==='MENSUAL'?p.precio_mensual:p.precio_anual;if(v===null)fail(409,'Periodicidad no disponible');precio=String(v);
   const m=await q(c,'SELECT modulo FROM saas_plan_modulos WHERE plan_id=? ORDER BY modulo',[b.plan_id]);snapshot=JSON.stringify({id:b.plan_id,nombre:p.nombre,codigo:p.codigo,revision:p.revision,max_sucursales:p.max_sucursales,max_usuarios:p.max_usuarios,max_mesas:p.max_mesas,modulos:m.map(v=>v.modulo)});
  }
  const amount=Math.round(Number(precio)*100);if(!Number.isSafeInteger(amount)||amount<=0||amount>100000000||amount!==b.total_centavos)fail(409,'El importe cambió o no admite pago en línea. Actualice los planes.');
  const tax=amount-Math.round(amount/(1+Number(cfg!.iva)/100));const tx='SAAS'+randomBytes(14).toString('hex');const token=open(String(cfg!.token_cifrado));
  await c.execute('INSERT INTO saas_payphone_pagos(client_tx,empresa_id,suscripcion_id,revision_esperada,usuario_id,plan_id,periodicidad,plan_snapshot,monto_centavos,iva_centavos,store_id,token_cifrado,vence) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL 15 MINUTE)',[tx,x.empresaId,s?String(s.id):null,s?Number(s.revision):null,x.usuarioId,b.plan_id,b.periodicidad,snapshot,amount,tax,cfg!.store_id,cfg!.token_cifrado]);
  return {token,storeId:String(cfg!.store_id),clientTransactionId:tx,amount,amountWithoutTax:tax?0:amount,amountWithTax:tax?amount-tax:0,tax,currency:'USD',reference:'NRF SaaS '+tx,expiresAt:Date.now()+600000};
 });res.status(201).json({ok:true,data});
});
// Provider confirmation is independent of the browser session. No sensitive card fields are persisted.
export const saasPayphonePublic=Router();saasPayphonePublic.use(noCache,rateLimit({windowMs:60000,limit:60,standardHeaders:true,legacyHeaders:false}));
async function apply(tx:string){return transaction(async c=>{
 const [initial]=await q(c,'SELECT CAST(empresa_id AS CHAR) empresa_id FROM saas_payphone_pagos WHERE client_tx=?',[tx]);if(!initial)return fail(404,'Pago no encontrado');
 const [e]=await q(c,'SELECT activo,es_demo FROM empresas WHERE id=? FOR UPDATE',[initial.empresa_id]);
 const [p]=await q(c,'SELECT * FROM saas_payphone_pagos WHERE client_tx=? FOR UPDATE',[tx]);if(!p)return fail(404,'Pago no encontrado');if(p.estado!=='CONFIRMADO')return {estado:String(p.estado)};
 const [s]=await q(c,"SELECT *,CASE WHEN estado='CANCELADA' THEN estado WHEN vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE estado END efectivo FROM saas_suscripciones WHERE empresa_id=? FOR UPDATE",[String(p.empresa_id)]);
 if(!Number(e?.activo)||Number(e?.es_demo)||(s?String(s.id):null)!==(p.suscripcion_id===null?null:String(p.suscripcion_id))||(s?Number(s.revision):null)!==(p.revision_esperada===null?null:Number(p.revision_esperada))){await c.execute("UPDATE saas_payphone_pagos SET estado='REVISION',detalle='La empresa o suscripción cambió después de iniciar el pago' WHERE client_tx=?",[tx]);return {estado:'REVISION'};}
 const unit=p.periodicidad==='MENSUAL'?'MONTH':'YEAR',precio=(Number(p.monto_centavos)/100).toFixed(2),snapshot=json(p.plan_snapshot);
 const extend=s?.efectivo==='ACTIVA';const base=extend?'GREATEST(vencimiento,UTC_TIMESTAMP(6))':'UTC_TIMESTAMP(6)';let sid:string;
 if(s){sid=String(s.id);await c.execute(`UPDATE saas_suscripciones SET plan_id=?,periodicidad=?,estado='ACTIVA',vencimiento=DATE_ADD(${base},INTERVAL 1 ${unit}),inicio=${extend?'inicio':'UTC_TIMESTAMP(6)'},precio=?,moneda='USD',plan_snapshot=?,revision=revision+1 WHERE id=?`,[String(p.plan_id),p.periodicidad,precio,snapshot,sid]);}
 else sid=await insert(c,`INSERT INTO saas_suscripciones(empresa_id,plan_id,periodicidad,estado,inicio,vencimiento,precio,moneda,plan_snapshot,prueba_utilizada) VALUES(?,?,?,'ACTIVA',UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 ${unit}),?,'USD',?,0)`,[String(p.empresa_id),String(p.plan_id),p.periodicidad,precio,snapshot]);
 const [next]=await q(c,'SELECT * FROM saas_suscripciones WHERE id=?',[sid]);await c.execute('INSERT INTO saas_suscripcion_historial(suscripcion_id,administrador_id,accion,motivo,anterior,nuevo) VALUES(?,NULL,?,?,?,?)',[sid,'pago_payphone','Pago SaaS '+tx,s?JSON.stringify(s):null,JSON.stringify(next)]);
 await c.execute("UPDATE saas_payphone_pagos SET estado='APLICADO',aplicado_en=UTC_TIMESTAMP(6),suscripcion_id=? WHERE client_tx=?",[sid,tx]);return {estado:'APLICADO'};
});}
const confirmSchema=z.object({id:z.coerce.number().int().positive().safe(),clientTxId:txSchema}).strict();
async function confirmPayment(b:z.infer<typeof confirmSchema>){
 // Persist the observed callback before contacting the provider, so ambiguous failures block new charges.
 await transaction(async c=>{const [p]=await q(c,'SELECT estado FROM saas_payphone_pagos WHERE client_tx=? FOR UPDATE',[b.clientTxId]);if(!p)return fail(404,'Pago no encontrado');if(p.estado==='PENDIENTE')await c.execute('UPDATE saas_payphone_pagos SET callback_id=? WHERE client_tx=?',[String(b.id),b.clientTxId]);});
 const result=await transaction(async c=>{
  const [p]=await q(c,'SELECT * FROM saas_payphone_pagos WHERE client_tx=? FOR UPDATE',[b.clientTxId]);if(!p)return fail(404,'Pago no encontrado');
  if(p.provider_id!==null&&String(p.provider_id)!==String(b.id))fail(409,'Identificador de pago no coincide');if(p.estado!=='PENDIENTE')return String(p.estado);
  const response=await fetch('https://paymentbox.payphonetodoesposible.com/api/confirm',{method:'POST',headers:{Authorization:'Bearer '+open(String(p.token_cifrado)),'Content-Type':'application/json'},body:JSON.stringify(b),signal:AbortSignal.timeout(12000),redirect:'error'}).catch(()=>null);
  if(!response?.ok)return fail(502,'No se pudo verificar el pago. No vuelva a pagar; consulte con NETCOMP RF.');
  const v=await response.json();if(String(v.clientTransactionId)!==b.clientTxId||String(v.transactionId)!==String(b.id))fail(409,'Respuesta PayPhone no coincide; contacte a NETCOMP RF.');
  if(Number(v.statusCode)===2&&v.transactionStatus==='Canceled'){await c.execute("UPDATE saas_payphone_pagos SET estado='CANCELADO',provider_id=? WHERE client_tx=?",[String(b.id),b.clientTxId]);return 'CANCELADO';}
  if(Number(v.statusCode)!==3||v.transactionStatus!=='Approved')return fail(409,'Pago no confirmado. No vuelva a pagar.');
  const valid=Number(v.amount)===Number(p.monto_centavos)&&v.currency==='USD';const state=valid?'CONFIRMADO':'REVISION';
  await c.execute('UPDATE saas_payphone_pagos SET estado=?,provider_id=?,autorizacion=?,confirmado_en=UTC_TIMESTAMP(6),detalle=? WHERE client_tx=?',[state,String(b.id),String(v.authorizationCode||'').slice(0,200),valid?null:'Importe o moneda no coincide',b.clientTxId]);return state;
 });
 return result==='CONFIRMADO'?await apply(b.clientTxId):{estado:result};
}
saasPayphonePublic.post('/confirmar',async(req,res)=>{res.json({ok:true,data:await confirmPayment(confirmSchema.parse(req.body))});});
saasPayphoneAdmin.post('/pagos/:tx/confirmar',async(req,res)=>{const b=confirmSchema.parse({id:req.body?.id,clientTxId:req.params.tx});res.json({ok:true,data:await confirmPayment(b)});});
saasPayphoneAdmin.post('/pagos/:tx/aplicar',async(req,res)=>{const tx=txSchema.parse(req.params.tx);res.json({ok:true,data:await apply(tx)});});
