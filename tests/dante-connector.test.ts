import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { authorized, serviceOrigin, probePeer } from '../src/modules/dante/transport';

const key = 'a'.repeat(64);
const contract = {ok:true,service:'dante-core',integration:'RESTAURANTE_NRF',protocol:'1',database:'online'};

test('claves ausentes, cortas o incorrectas fallan cerradas',()=>{
  assert.equal(authorized(undefined,key),false);
  assert.equal(authorized('short','short'),false);
  assert.equal(authorized(key,'b'.repeat(64)),false);
  assert.equal(authorized(key,key),true);
});
test('solo HTTPS o HTTP loopback, sin credenciales ni rutas',()=>{
  assert.equal(serviceOrigin('http://127.0.0.1:4100').hostname,'127.0.0.1');
  for (const raw of ['http://example.org','https://example.org/path','https://user:pass@example.org','https://example.org?q=x','ftp://example.org','']) {
    assert.throws(()=>serviceOrigin(raw));
  }
});
test('contrato autenticado, HTTP 401/503, identidad incorrecta, exceso y redirecciones',async()=>{
  let redirectHits=0;
  const server=createServer((req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.url==='/redirected'){redirectHits++;res.end(JSON.stringify(contract));return;}
    if(req.headers['x-dante-service-key']!==key){res.writeHead(401).end('{}');return;}
    if(req.url==='/offline'){res.writeHead(503).end('{}');return;}
    if(req.url==='/wrong'){res.end(JSON.stringify({...contract,service:'wrong'}));return;}
    if(req.url==='/large'){res.end('x'.repeat(9000));return;}
    if(req.url==='/redirect'){res.writeHead(302,{Location:'/redirected'}).end();return;}
    res.end(JSON.stringify(contract));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const origin='http://127.0.0.1:'+address.port;
  try {
    assert.deepEqual(await probePeer(origin,key,'/health',contract.service),contract);
    await assert.rejects(probePeer(origin,'b'.repeat(64),'/health',contract.service),/PEER_HTTP_401/);
    await assert.rejects(probePeer(origin,key,'/offline',contract.service),/PEER_HTTP_503/);
    await assert.rejects(probePeer(origin,key,'/wrong',contract.service),/INVALID_PEER_RESPONSE/);
    await assert.rejects(probePeer(origin,key,'/large',contract.service),/INVALID_PEER_RESPONSE/);
    await assert.rejects(probePeer(origin,key,'/redirect',contract.service));
    assert.equal(redirectHits,0);
  } finally {server.close();await once(server,'close');}
});

test('ruta NRF: autenticación, base disponible, base caída y claves iguales',async()=>{
  Object.assign(process.env,{DB_USER:'test',DB_PASSWORD:'test',DB_NAME:'restaurante_nrf_dev',JWT_SECRET:'x'.repeat(32),CORS_ORIGIN:'http://localhost:3000',RESTAURANTE_NRF_SERVICE_KEY:key,DANTE_NRF_SERVICE_KEY:'b'.repeat(64)});
  const {pool}=await import('../src/database/pool');
  const {env}=await import('../src/config/env');
  const {danteConnector}=await import('../src/modules/dante/routes');
  const {default:express}=await import('express');
  let databaseOnline=true, queries=0;
  const original=pool.query;
  (pool as any).query=async()=>{queries++;if(!databaseOnline)throw new Error('offline');return [[],[]];};
  const app=express();app.use('/api/v1/internal/dante',danteConnector);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const origin='http://127.0.0.1:'+address.port;
  const path='/api/v1/internal/dante/health';
  try {
    assert.equal((await fetch(origin+path)).status,401);
    assert.equal(queries,0);
    assert.equal((await probePeer(origin,key,path,'restaurante-nrf')).database,'online');
    databaseOnline=false;
    await assert.rejects(probePeer(origin,key,path,'restaurante-nrf'),/PEER_HTTP_503/);
    env.DANTE_NRF_SERVICE_KEY=key;
    await assert.rejects(probePeer(origin,key,path,'restaurante-nrf'),/PEER_HTTP_503/);
  } finally {
    pool.query=original;await pool.end();server.close();await once(server,'close');
  }
});
