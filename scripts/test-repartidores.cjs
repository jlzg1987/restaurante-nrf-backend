// Ejecutar tras npm run build. Simulación de consultas; no usa MySQL real.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../dist/modules/administracion/repartidores.js'),'utf8');
const ctx={empresaId:'10',sucursalId:'20',miembroId:'1',permisos:new Set(['delivery.repartir','roles.asignar'])};
function fixture({registered=true,active=true,permission=true,ownScope=true}={}){
 const calls=[],routes={};const chain=new Proxy(function(){},{get:()=>chain,apply:()=>chain});
 const query=async(sql,args)=>{calls.push({sql,args});assert.equal((sql.match(/\?/g)||[]).length,args.length);assert.equal(args[0],'10');assert.equal(args[1],'20');if(sql.includes('FOR UPDATE'))return registered&&ownScope?[{activo:active?1:0}]:[];assert.match(sql,/JOIN repartidores_delivery rd/);assert.match(sql,/rd\.sucursal_id=mr\.sucursal_id/);assert.match(sql,/rd\.activo=1/);assert.match(sql,/pe\.codigo='delivery\.repartir'/);return registered&&active&&permission&&ownScope?[{id:'7',nombre:'Repartidor'}]:[];};
 const router={get:(path,...handlers)=>{routes['GET '+path]=handlers;},post:(path,...handlers)=>{routes['POST '+path]=handlers;},put:(path,...handlers)=>{routes['PUT '+path]=handlers;}};
 const deps={'express':{Router:()=>router},'zod':{z:chain},'bcryptjs':{},'../../middlewares/auth':{id:chain,requirePermission:p=>p},'../../database/pool':{rows:query},'../auditoria/service':{},'./caja':{q:(_c,s,a)=>query(s,a),scope:x=>[x.empresaId,x.sucursalId],fail:(m,status)=>{throw Object.assign(Error(m),{status});}}};
 const mod={exports:{}};vm.runInNewContext(source,{exports:mod.exports,module:mod,require:n=>{if(!(n in deps))throw Error(n);return deps[n];}});return {api:mod.exports,calls,routes};
}
test('permiso de reparto sin registro explícito no habilita al administrador',async()=>{const f=fixture({registered:false});assert.equal(await f.api.repartidorActivo(ctx,'7'),false);await assert.rejects(f.api.exigirRepartidor({},ctx,'7'),/no registrado/);});
test('perfil activo y autorizado permite asignar con bloqueo transaccional',async()=>{const f=fixture();assert.equal(await f.api.repartidorActivo(ctx,'7'),true);await f.api.exigirRepartidor({},ctx,'7');assert.match(f.calls[1].sql,/FOR UPDATE/);});
test('perfil inactivo no permite asignar',async()=>{const f=fixture({active:false});assert.equal(await f.api.repartidorActivo(ctx,'7'),false);await assert.rejects(f.api.exigirRepartidor({},ctx,'7'),/inactivo/);});
test('permiso revocado impide acceso y asignación',async()=>{const f=fixture({permission:false});assert.equal(await f.api.repartidorActivo(ctx,'7'),false);await assert.rejects(f.api.exigirRepartidor({},ctx,'7'),/sin permiso/);});
test('perfil de otra sucursal no permite asignar',async()=>{const f=fixture({ownScope:false});await assert.rejects(f.api.exigirRepartidor({},ctx,'7'),/no registrado/);});
test('selector usa registro explícito, no todos los usuarios con permisos',async()=>{const f=fixture({registered:false});let response;const handlers=f.routes['GET /'];assert.equal(handlers[0],'delivery.leer');await handlers.at(-1)({ctx},{json:r=>response=r});assert.equal(response.data.length,0);});
test('rutas administrativas exigen permisos de gestión y delegación',()=>{const f=fixture();for(const route of ['POST /registro','PUT /registro/:id']){const handlers=f.routes[route];for(const p of ['delivery.gestionar','agenda.configurar','usuarios.leer','roles.asignar'])assert.ok(handlers.includes(p));}});
