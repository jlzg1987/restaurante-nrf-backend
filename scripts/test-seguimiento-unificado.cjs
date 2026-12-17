// Simulated handlers; run after npm run build. No calls to production, MySQL, PayPhone or SRI.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=name=>fs.readFileSync(require.resolve('../dist/modules/administracion/'+name+'.js'),'utf8');
const webToken='a'.repeat(64),localToken='b'.repeat(64),context={empresaId:'2',sucursalId:'3',miembroId:'4',permisos:new Set(['delivery.leer','caja.leer'])};
const chain=new Proxy(function(){},{get:(_t,k)=>k==='parse'?v=>v:chain,apply:()=>chain});
function routerFixture(){const handlers={};return {handlers,router:{use:()=>{},get:(p,...h)=>handlers['GET '+p]=h,post:(p,...h)=>handlers['POST '+p]=h,put:(p,...h)=>handlers['PUT '+p]=h}};}
const fail=(m,status)=>{throw Object.assign(Error(m),{status});};
function load(name,dependencies,router){vm.runInNewContext(source(name),{exports:{},require:n=>n==='express'?{Router:()=>router}:n==='zod'?{z:chain}:n==='node:crypto'?require(n):n==='express-rate-limit'?Object.assign(()=>{}, {rateLimit:()=>{}}):dependencies[n]||{},process:{env:{}},console});}
const check=(sql,args)=>assert.equal((sql.match(/\?/g)||[]).length,args.length,sql);
async function call(handlers,key,req){let result,headers={};const res={set:(k,v)=>{headers[k]=v;return res;},json:v=>{result=v;return res;}};await handlers[key].at(-1)(req,res);return {result,headers};}
function issue({canal='CAJA',exists=true,token=null}={}){const {router,handlers}=routerFixture(),writes=[],reads=[],audits=[];
 const row={id:'6',canal,seguimiento_local:token,cliente:'Ana',telefono:'0981234567',restaurante:'Demo'};
 const c={execute:async(sql,args)=>{check(sql,args);writes.push({sql,args});row.seguimiento_local=args[0];}};
 const q=async(_c,sql,args)=>{check(sql,args);reads.push({sql,args});assert.deepEqual([...args],['2','3','6']);if(sql.includes('FROM pedidos_web_marketplace'))return [{id:'9',seguimiento:webToken,telefono:'0981234567',nombre_cliente:'Ana',nombre_restaurante:'Demo Web'}];return exists?[row]:[];};
 load('reservas-delivery',{'../../middlewares/auth':{id:chain,requirePermission:p=>p},'./caja':{scope:x=>[x.empresaId,x.sucursalId],transaction:fn=>fn(c),q,fail},'../auditoria/service':{audit:async(...args)=>audits.push(args)},'./sri':{fiscalInput:chain}},router);
 const key='POST /externos/:id/seguimiento';return {writes,reads,audits,handlers,key,request:(ctx=context)=>call(handlers,key,{ctx,params:{id:'6'},body:{verificado:true}})};
}
function publicTracking({local={},web=false,missing=false}={}){const {router,handlers}=routerFixture(),reads=[];
 const l={id:'6',empresa_id:'2',tipo:'DELIVERY',estado:'CONFIRMADO',estado_entrega:'PENDIENTE',pendientes:1,restaurante:'Demo',cuenta_id:'8',cuenta_estado:'ABIERTA',subtotal:'5.00',tarifa:'4.00',...local};
 const rows=async(sql,args)=>{check(sql,args);reads.push({sql,args});if(sql.includes('FROM pedidos_web_marketplace w'))return web?[{id:'9',nombre_restaurante:'Demo Web',estado:'PAGADO',modalidad:'DELIVERY',estado_operativo:'CONFIRMADO',estado_entrega:'PENDIENTE',pendientes:1,subtotal_centavos:500,envio_centavos:400,monto_centavos:900,items:[{nombre:'Caldo',cantidad:1,precio_centavos:500}],tipo_fiscal:'05',fiscal_estado:'AUTORIZADO'}]:[];
 if(sql.includes('p.seguimiento_local=?'))return missing?[]:[l];
 if(sql.includes('FROM cuentas_items ci')){assert.deepEqual([...args],['2','8','6']);return [{nombre:'Caldo',cantidad:'1',precio_unitario:'5.00',importe:'5.00'}];}throw Error('Unexpected SQL '+sql);};
 load('marketplace-checkout',{'../../database/pool':{rows},'./caja':{fail},'../../middlewares/auth':{id:chain},'./marketplace-fulfillment':{fiscalContact:chain}},router);
 return {reads,request:()=>call(handlers,'POST /seguimiento',{body:{token:web?webToken:localToken}})};
}
test('creates private local token once and reuses it; no token in audit',async()=>{const f=issue();const a=await f.request(),b=await f.request();assert.match(a.result.data.token,/^[a-f0-9]{64}$/);assert.equal(a.result.data.token,b.result.data.token);assert.equal(f.writes.length,1);assert.equal(a.headers['Cache-Control'],'no-store');assert.ok(f.handlers[f.key].includes('delivery.leer'));assert.ok(!JSON.stringify(f.audits).includes(a.result.data.token));});
test('reuses original web token without writing a local token',async()=>{const f=issue({canal:'WEB'});const {result}=await f.request();assert.equal(result.data.token,webToken);assert.equal(result.data.pedido,'9');assert.equal(f.writes.length,0);});
test('rejects missing order and unauthorized operators',async()=>{const f=issue({exists:false});await assert.rejects(f.request(),e=>e.status===404);await assert.rejects(f.request({...context,permisos:new Set(['delivery.leer'])}),e=>e.status===403);assert.equal(f.writes.length,0);});
for(const [name,local,expected] of [
 ['received without payment',{},'RECIBIDO'],['preparation',{estado:'EN_PROCESO'},'EN_PREPARACION'],['ready',{pendientes:0},'LISTO'],['on the way',{estado_entrega:'EN_CAMINO'},'EN_CAMINO'],['delivered',{estado_entrega:'ENTREGADO'},'ENTREGADO'],['cancelled',{estado:'CANCELADO',estado_entrega:'LISTO'},'CANCELADO'],['pickup',{tipo:'RETIRO',estado_entrega:'LISTO'},'LISTO']])test('public local: '+name,async()=>{const f=publicTracking({local});const {result}=await f.request(),d=result.data;assert.equal(d.estado,expected);assert.equal(d.origen,'LOCAL');assert.equal(d.pagado,false);assert.equal(d.mostrar_factura,false);assert.equal(d.monto_centavos,900);assert.equal(d.items[0].importe_centavos,500);assert.equal(d.empresa_id,undefined);assert.equal(d.telefono,undefined);assert.equal(d.cuenta_id,undefined);assert.equal(d.referencia_pago,null);});
test('local payment confirmed independently of preparation',async()=>{const {result}=await publicTracking({local:{cuenta_estado:'PAGADA'}}).request();assert.equal(result.data.estado,'RECIBIDO');assert.equal(result.data.pagado,true);});
test('web tracking remains unchanged and does not query local token',async()=>{const f=publicTracking({web:true});const {result}=await f.request();assert.equal(result.data.estado,'PAGADO');assert.equal(result.data.pagado,true);assert.equal(result.data.mostrar_factura,true);assert.equal(f.reads.length,1);});
test('unknown public token returns 404',async()=>{await assert.rejects(publicTracking({missing:true}).request(),e=>e.status===404);});
