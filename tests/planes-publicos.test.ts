import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {RowDataPacket} from 'mysql2/promise';
import express from 'express';
import type {AddressInfo} from 'node:net';

process.env.NODE_ENV='test';
process.env.DB_USER='unit_test';
process.env.DB_PASSWORD='';
process.env.DB_NAME='restaurante_nrf_dev';
process.env.JWT_SECRET='unit-test-secret-never-use-in-production-123';
process.env.CORS_ORIGIN='http://localhost:3000';

const fixture = {
 id:'9007199254740993',nombre:'Plan de prueba',descripcion:'Solo fixture',
 moneda:'USD',precio_mensual:'18.50',precio_anual:null,max_sucursales:1,
 max_usuarios:null,max_mesas:10,modulos_csv:'operacion,qr,interno',
 revision:4,token_cifrado:'No debe salir',empresa_id:'100'
} as unknown as RowDataPacket;

test('Consulta pública: filtros de visibilidad y proyección explícita, sin secretos', async()=>{
 const {listarPlanesPublicos}=await import('../src/modules/superadmin/planes-publicos');
 const data=await listarPlanesPublicos(async sql=>{
  assert.match(sql,/p\.activo=1 AND p\.visible=1 AND p\.moneda='USD'/);
  assert.match(sql,/p\.precio_mensual IS NOT NULL OR p\.precio_anual IS NOT NULL/);
  assert.doesNotMatch(sql,/SELECT\s+\*/i);
  return [fixture];
 });
 assert.deepEqual(data,[{
  id:'9007199254740993',nombre:'Plan de prueba',descripcion:'Solo fixture',moneda:'USD',
  precio_mensual:'18.50',precio_anual:null,max_sucursales:1,max_usuarios:null,max_mesas:10,
  modulos:[{codigo:'operacion',nombre:'Mesas, pedidos, caja y cocina'},{codigo:'qr',nombre:'Menú y autoservicio QR'}],
 }]);
});

test('GET anónimo, tarifas anuales, cero y catálogo vacío', async()=>{
 const {crearPlanesPublicos}=await import('../src/modules/superadmin/planes-publicos');
 let datos = [{...fixture,precio_mensual:null,precio_anual:'120.00'},{...fixture,id:'2',precio_mensual:'0.00',precio_anual:null}] as RowDataPacket[];
 const app=express();
 app.use('/api/v1/publico/saas/planes',crearPlanesPublicos(async()=>datos));
 const server=app.listen(0,'127.0.0.1');
 await new Promise<void>(resolve=>server.once('listening',resolve));
 try{
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/publico/saas/planes';
  const response=await fetch(url);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const result=await response.json();
  assert.equal(result.ok,true);
  assert.equal(result.data[0].precio_mensual,null);
  assert.equal(result.data[0].precio_anual,'120.00');
  assert.equal(result.data[1].precio_mensual,'0.00');
  datos=[];
  assert.deepEqual(await (await fetch(url)).json(),{ok:true,data:[]});
  assert.equal((await fetch(url,{method:'POST'})).status,404);
 } finally { await new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve())); }
});
