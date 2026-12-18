import {rows,insert} from '../../database/pool';
import {transaction,q,scope,fail} from './caja';
import {audit} from '../auditoria/service';
import {notify} from './servicio';
import {config as sriConfig,motor} from './sri-config';
import {reservarFiscal,emitirFiscal,fiscalInput} from './sri';
import type {Context} from '../../middlewares/auth';
import type {RowDataPacket} from 'mysql2/promise';
import {z} from 'zod';
export const enabled=()=>process.env.B03_MARKETPLACE_AUTO_ENABLE==='1';
const usd=(n:number)=>(n/100).toFixed(2);
const parsed=(v:unknown)=>typeof v==='string'?JSON.parse(v):v;
// No sesión humana ni permisos ficticios. Solo invocado internamente con un pago verificado.
const actor=(p:RowDataPacket):Context=>({empresaId:String(p.empresa_id),sucursalId:String(p.sucursal_id),usuarioId:'',miembroId:'',permisos:new Set()});
export const fiscalContact=z.object({tipoIdentificacion:z.enum(['04','05','06','07']),identificacion:z.string().trim().min(1).max(30),razonSocial:z.string().trim().min(2).max(160)}).strict().superRefine((v,c)=>{if(v.tipoIdentificacion==='04'&&!/^\d{13}$/.test(v.identificacion)||v.tipoIdentificacion==='05'&&!/^\d{10}$/.test(v.identificacion)||v.tipoIdentificacion==='07'&&(v.identificacion!=='9999999999999'||v.razonSocial!=='CONSUMIDOR FINAL'))c.addIssue({code:'custom',path:['identificacion'],message:'Identificación fiscal inválida'});});
export async function fiscalPreflight(x:Context){const cfg=await sriConfig(x);const [r]=await rows("SELECT valor FROM configuraciones WHERE empresa_id=? AND sucursal_id=? AND clave='sri.perfil'",scope(x));const ambiente=String(parsed(r?.valor)?.ambiente||'');const expected=process.env.B03_MARKETPLACE_SRI_AMBIENTE||'1';if(!['1','2'].includes(expected)||ambiente!==expected||ambiente==='2'&&!cfg.permitirProduccion)return fail('Ambiente fiscal del restaurante no disponible para ventas web',503);return {cfg,ambiente};}
export async function fulfill(pid:string){
 if(!enabled())return;
 try{await transaction(async c=>{
  const [p]=await q(c,'SELECT * FROM pedidos_web_marketplace WHERE id=? FOR UPDATE',[pid]);
  if(!p||p.estado!=='PAGADO_PENDIENTE_PROCESO'||!p.fiscal_datos||p.pedido_operativo_id)return;
  if(!p.provider_id||Number(p.monto_confirmado_centavos)!==Number(p.monto_centavos))return fail('Pago no conciliado');
  const x=actor(p);
  const [company]=await q(c,'SELECT activo FROM empresas WHERE id=? FOR UPDATE',[x.empresaId]);
  if(!Number(company?.activo))return; // Resume paid pending orders after activation.
  // Serialize CRM lookup and order creation by branch, no cross-tenant identity merge.
  const [branch]=await q(c,'SELECT id FROM sucursales WHERE empresa_id=? AND id=? FOR UPDATE',scope(x));if(!branch)return fail('Sucursal no encontrada');
  const f=parsed(p.fiscal_datos);const items=parsed(p.items) as {plato_id:string;estacion_id:string|null;nombre:string;cantidad:number;precio_centavos:number}[];
  if(!Array.isArray(items)||!items.length||items.reduce((s,i)=>s+i.cantidad*i.precio_centavos,0)!==Number(p.subtotal_centavos))return fail('Detalle del pedido inconsistente');
  // Reuse only a unique exact phone+email+document match. Never merge by name.
  const matches=await q(c,'SELECT id FROM clientes WHERE empresa_id=? AND telefono=? AND email=? AND documento <=> ? LIMIT 2 FOR UPDATE',[x.empresaId,String(p.telefono_normalizado),String(p.email),f.tipoIdentificacion==='07'?null:String(f.identificacion)]);
  const cliente=matches.length===1?String(matches[0]!.id):await insert(c,'INSERT INTO clientes(empresa_id,nombre,documento,telefono,email) VALUES(?,?,?,?,?)',[x.empresaId,String(p.nombre_cliente),f.tipoIdentificacion==='07'?null:String(f.identificacion),String(p.telefono_normalizado),String(p.email)]);
  const key='marketplace-'+p.client_tx;
  const pedido=await insert(c,"INSERT INTO pedidos(empresa_id,sucursal_id,cliente_id,canal,tipo,estado,confirmado_en,clave_idempotencia,observaciones) VALUES(?,?,?,'WEB',?,'CONFIRMADO',?,?,?)",[...scope(x),cliente,String(p.modalidad),String(p.confirmado_en),key,p.observaciones?String(p.observaciones):null]);
  const cuenta=await insert(c,"INSERT INTO cuentas(empresa_id,sucursal_id,pedido_id,cliente_id,estado) VALUES(?,?,?,?,'PAGADA')",[...scope(x),pedido,cliente]);
  for(const i of items){
   // The paid snapshot is authoritative; no reprice after confirmation. FK failures leave payment pending recovery.
   const iid=await insert(c,"INSERT INTO pedidos_items(empresa_id,pedido_id,plato_id,estacion_id,nombre_snapshot,cantidad,precio_unitario,observaciones,estado) VALUES(?,?,?,?,?,?,?,?,'CONFIRMADO')",[x.empresaId,pedido,i.plato_id,i.estacion_id,i.nombre,i.cantidad,usd(i.precio_centavos),p.observaciones?String(p.observaciones):null]);
   await c.execute('INSERT INTO cuentas_items(empresa_id,cuenta_id,item_id,cantidad,subtotal) VALUES(?,?,?,?,?)',[x.empresaId,cuenta,iid,i.cantidad,usd(i.cantidad*i.precio_centavos)]);
   await c.execute("INSERT INTO items_eventos(empresa_id,item_id,miembro_id,estado_nuevo) VALUES(?,?,NULL,'CONFIRMADO')",[x.empresaId,iid]);
  }
  const direccion=p.modalidad==='DELIVERY'?[p.sector_nombre,p.direccion,p.referencia,p.telefono,p.ubicacion_lat!=null&&p.ubicacion_lng!=null?`GPS: ${p.ubicacion_lat}, ${p.ubicacion_lng}`:null].filter(Boolean).join(' · '):null;
  await c.execute("INSERT INTO entregas(empresa_id,pedido_id,direccion_snapshot,tarifa,estado) VALUES(?,?,?,?,'PENDIENTE')",[x.empresaId,pedido,direccion,usd(Number(p.envio_centavos))]);
  await c.execute("INSERT INTO pagos(empresa_id,cuenta_id,turno_id,metodo,monto,referencia,estado,clave_idempotencia,creado_en) VALUES(?,?,NULL,?,?,?,'CONFIRMADO',?,?)",[x.empresaId,cuenta,/^(Credit|Debit)$/i.test(String(p.card_type||''))?'TARJETA':'OTRO',usd(Number(p.monto_centavos)),'PayPhone '+p.provider_id,key,String(p.confirmado_en)]);
  await c.execute("UPDATE pedidos_web_marketplace SET estado='PAGADO',pedido_operativo_id=?,cuenta_id=?,error_operativo=NULL,notificado_en=UTC_TIMESTAMP(6) WHERE id=?",[pedido,cuenta,pid]);
  await notify(c,x,'PEDIDO_WEB_PAGADO',`Nueva venta web #${pid} · Pedido #${pedido} · ${p.modalidad} · $${usd(Number(p.monto_centavos))} · pagado, enviado a cocina`,['caja.leer','empresa.editar']);
  await notify(c,x,'COMANDA_WEB_NUEVA',`Pedido web #${pedido} · ${p.modalidad} · pagado`,'comandas.preparar');
  await audit(c,{...x,miembroId:null},'VENTA_WEB_AUTOMATICA','pedidos_web_marketplace',pid,null,{pedido,cuenta,providerId:p.provider_id});
 });}catch(e){await transaction(async c=>{const [p]=await q(c,'SELECT empresa_id,sucursal_id,error_operativo,estado FROM pedidos_web_marketplace WHERE id=? FOR UPDATE',[pid]);if(!p||p.estado!=='PAGADO_PENDIENTE_PROCESO')return;await c.execute('UPDATE pedidos_web_marketplace SET proceso_intento=UTC_TIMESTAMP(6),error_operativo=? WHERE id=?',['Pago recibido; integración operativa pendiente',pid]);if(!p.error_operativo)await notify(c,actor(p),'PEDIDO_WEB_REVISION',`Pedido web #${pid}: pago recibido, integración pendiente. No cobrar nuevamente.`,['caja.leer','empresa.editar']);});console.error('B03.4 integración pendiente',pid,e instanceof Error?e.name:'Error');}
}
export async function fiscalize(p:RowDataPacket){
 if(!enabled()||!p.cuenta_id||!p.fiscal_datos)return;
 const x=actor(p),aid=String(p.cuenta_id),pid=String(p.id),f=parsed(p.fiscal_datos);
 // Claim attempt to avoid concurrent worker requests. Motor's external id also prevents duplicate documents.
 const claim=await transaction(async c=>{const [r]=await q(c,'SELECT fiscal_intento,fiscal_intento>UTC_TIMESTAMP(6)-INTERVAL 10 MINUTE reciente FROM pedidos_web_marketplace WHERE id=? FOR UPDATE',[pid]);if(!r||Number(r.reciente))return false;await c.execute('UPDATE pedidos_web_marketplace SET fiscal_intento=UTC_TIMESTAMP(6) WHERE id=?',[pid]);return true;});if(!claim)return;
 try{const {cfg,ambiente}=await fiscalPreflight(x);if(f.ambiente!==ambiente||f.emisorId!==cfg.emisorId||f.puntoEmisionId!==cfg.puntoEmisionId)return fail('Ambiente, emisor o punto de emisión fiscal cambió');
  const d=fiscalInput.parse({tipoIdentificacion:f.tipoIdentificacion,identificacion:f.identificacion,razonSocial:f.razonSocial,email:String(p.email),direccion:String(p.direccion||'').slice(0,500),codigoPorcentaje:f.codigoPorcentaje,porcentajeIva:f.porcentajeIva});
  const [old]=await rows("SELECT estado,datos_snapshot FROM documentos_fiscales WHERE empresa_id=? AND cuenta_id=? AND tipo='01' ORDER BY id DESC LIMIT 1",[x.empresaId,aid]);
  if(!old)await transaction(c=>reservarFiscal(c,x,aid,d,cfg,true));
  const [doc]=await rows("SELECT estado,datos_snapshot FROM documentos_fiscales WHERE empresa_id=? AND cuenta_id=? AND tipo='01' ORDER BY id DESC LIMIT 1",[x.empresaId,aid]);
  if(parsed(doc?.datos_snapshot)?.revision==='PENDIENTE_REVISION')return; // B04.2: only accountant may approve CF in test mode
  if(f.tipoIdentificacion==='07'&&ambiente==='1'&&parsed(doc?.datos_snapshot)?.revision!=='APROBADA')return; // legacy pending CF: never auto-emit
  if(doc?.estado==='RECHAZADO'||doc?.estado==='ANULADO')return; // never auto-resubmit rejected or void documents
  if(doc?.estado!=='AUTORIZADO'){const result=await emitirFiscal(x,aid);if(result?.estado==='RECHAZADO')return fail('Comprobante rechazado por el Motor SRI');}
  await transaction(c=>c.execute('UPDATE pedidos_web_marketplace SET error_fiscal=NULL WHERE id=?',[pid]));
 }catch(e){await transaction(async c=>{const [r]=await q(c,'SELECT error_fiscal FROM pedidos_web_marketplace WHERE id=? FOR UPDATE',[pid]);await c.execute('UPDATE pedidos_web_marketplace SET error_fiscal=? WHERE id=?',['Facturación pendiente; revisar configuración y medio de pago',pid]);if(!r?.error_fiscal)await notify(c,x,'PEDIDO_WEB_FISCAL',`Pedido web #${pid}: venta pagada, comprobante fiscal pendiente.`,['caja.leer','empresa.editar']);});console.error('B03.4 fiscal pendiente',pid,e instanceof Error?e.name:'Error');}
}
export async function fiscalFile(p:RowDataPacket,tipo:'ride'|'xml-autorizado',local=false){
 const x=actor(p);const [d]=await rows("SELECT motor_referencia,estado,datos_snapshot FROM documentos_fiscales WHERE empresa_id=? AND cuenta_id=? AND tipo='01' ORDER BY id DESC LIMIT 1",[x.empresaId,String(p.cuenta_id)]);
 if(d?.estado!=='AUTORIZADO'||!d.motor_referencia)return fail('Factura aún no autorizada',404);
 const s=parsed(d.datos_snapshot);
 if(local&&(!['04','05','06','08'].includes(String(s?.payload?.cliente?.tipoIdentificacion))||s.revision==='PENDIENTE_REVISION'))return fail('Factura no disponible',404);
 const fiscal=local?await (async()=>{const cfg=await sriConfig(x);const [r]=await rows("SELECT valor FROM configuraciones WHERE empresa_id=? AND sucursal_id=? AND clave='sri.perfil'",scope(x));return {cfg,ambiente:String(parsed(r?.valor)?.ambiente||'')};})():await fiscalPreflight(x);
 const {cfg,ambiente}=fiscal;if(!['1','2'].includes(ambiente)||s.ambiente!==ambiente||s.payload.emisorId!==cfg.emisorId||s.payload.puntoEmisionId!==cfg.puntoEmisionId)return fail('Configuración fiscal no coincide');
 const r=await motor(cfg,`/comprobantes/${d.motor_referencia}/archivo/${tipo}`);if(!r.ok)return fail('Archivo no disponible',502);return Buffer.from(await r.arrayBuffer());
}
