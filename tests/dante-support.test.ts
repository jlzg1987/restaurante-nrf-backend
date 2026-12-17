import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {decideLocal,validReply} from '../src/modules/dante/support-policy';

const normal={enabled:true,priority:'NORMAL',messages:[{cuerpo:'¿Dónde veo mis gastos?',imagen_mime:null}],turns:0,expired:false};
test('clasificación local: prioridad, privacidad, evidencias, tiempo, límites y petición humana',()=>{
  assert.equal(decideLocal(normal),null);
  assert.equal(decideLocal({...normal,enabled:false}),'DESHABILITADO');
  assert.equal(decideLocal({...normal,priority:'ALTA'}),'PRIORIDAD_ALTA');
  assert.equal(decideLocal({...normal,expired:true}),'TIEMPO_AGOTADO');
  assert.equal(decideLocal({...normal,turns:4}),'LIMITE_TURNOS');
  assert.equal(decideLocal({...normal,messages:[{cuerpo:'captura',imagen_mime:'image/png'}]}),'EVIDENCIA');
  for(const cuerpo of ['Mi contraseña es abc','Mi correo: foo@bar.com','Mi cédula es 1234567890']){
    assert.equal(decideLocal({...normal,messages:[{cuerpo,imagen_mime:null}]}),'DATOS_SENSIBLES');
  }
  assert.equal(decideLocal({...normal,messages:[{cuerpo:'Quiero un humano',imagen_mime:null}]}),'SOLICITUD_HUMANA');
  assert.equal(decideLocal({...normal,messages:Array(6).fill(normal.messages[0])}),'CONTEXTO_EXCESIVO');
});
test('contrato de respuesta no acepta contenido incorrecto ni identidad falsa',()=>{
  const reply={ok:true,service:'dante-core',integration:'RESTAURANTE_NRF',protocol:'1',message:'Hola',escalate:false,reason:'SALUDO'};
  assert.equal(validReply(reply),true);
  for(const patch of [{service:'wrong'},{message:''},{message:'x'.repeat(4001)},{escalate:'false'},{reason:'texto extraño'}])assert.equal(validReply({...reply,...patch}),false);
});
test('cliente HTTP y descarte de trabajos obsoletos o transferidos',async()=>{
  const key='a'.repeat(64);
  let mode='normal';let onReply=()=>{};
  const server=createServer((req,res)=>{
    assert.equal(req.url,'/api/v1/internal/restaurante-nrf/support/message');
    assert.equal(req.headers['x-dante-service-key'],key);
    const chunks:Buffer[]=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{
      assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()),{message:'Hola',category:'OTRO'});
      res.setHeader('Content-Type','application/json');
      if(mode==='offline'){res.writeHead(503).end('{}');return;}
      onReply();res.end(JSON.stringify({ok:true,service:'dante-core',integration:'RESTAURANTE_NRF',protocol:'1',message:'Hola, soy Dante.',escalate:false,reason:'SALUDO'}));
    });
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');const a=server.address();assert.ok(a&&typeof a!=='string');
  Object.assign(process.env,{DB_USER:'test',DB_PASSWORD:'test',DB_NAME:'restaurante_nrf_dev',JWT_SECRET:'x'.repeat(32),CORS_ORIGIN:'http://localhost:3000',DANTE_SUPPORT_ENABLED:'true',DANTE_NRF_SERVICE_KEY:key,RESTAURANTE_NRF_SERVICE_KEY:'b'.repeat(64),DANTE_CORE_BASE_URL:'http://127.0.0.1:'+a.port});
  const {consultarSoporteDante}=await import('../src/modules/dante/client');
  const {isCurrentJob,procesarTicketDante}=await import('../src/modules/dante/support-worker');
  const {pool}=await import('../src/database/pool');
  try{
    assert.equal((await consultarSoporteDante('Hola','OTRO')).message,'Hola, soy Dante.');
    mode='offline';await assert.rejects(consultarSoporteDante('Hola','OTRO'),/DANTE_SUPPORT_UNAVAILABLE/);
    const valid={terminal:false,canal:'DANTE',pending:'15',lease:'uuid',jobMessage:'15',jobToken:'uuid'};
    assert.equal(isCurrentJob(valid),true);
    for(const patch of [{terminal:true},{canal:'HUMANO'},{pending:'16'},{lease:'new'}])assert.equal(isCurrentJob({...valid,...patch}),false);
    // Simulación del repositorio SQL: el worker real reclama, llama HTTP y finaliza.
    // No sustituye una prueba MySQL de bloqueo/concurrencia.
    let state={canal:'DANTE',pendiente:'15',lease_token:null as string|null},inserted=0,derived=0,audited=0;
    const original=pool.getConnection;
    const fake={
      async query(sql:string){if(sql.includes('LAST_INSERT_ID'))return [[{id:'99'}],[]];return [[],[]];},
      async beginTransaction(){},async commit(){},async rollback(){},release(){},
      async execute(sql:string,p:any[]){
        if(sql.startsWith('SELECT estado,categoria'))return [[{estado:'PENDIENTE',categoria:'OTRO',prioridad:'NORMAL'}],[]];
        if(sql.startsWith('SELECT *,CAST(pendiente_id'))return [[{...state,mensaje:state.pendiente,procesada:'0',turnos:0,vencida:0}],[]];
        if(sql.startsWith('UPDATE saas_soporte_dante SET lease_token')){state.lease_token=p[0];return [[],[]];}
        if(sql.startsWith('SELECT cuerpo,imagen_mime'))return [[{cuerpo:'Hola',imagen_mime:null}],[]];
        if(sql.startsWith('SELECT estado,empresa_id'))return [[{estado:'PENDIENTE',empresa_id:'1',sucursal_id:'1'}],[]];
        if(sql.startsWith('SELECT canal,CAST'))return [[{...state}],[]];
        if(sql.startsWith('SELECT id FROM saas_soporte_mensajes'))return [[{id:'15'}],[]];
        if(sql.startsWith('INSERT INTO saas_soporte_mensajes')){inserted++;return [[],[]];}
        if(sql.startsWith('INSERT INTO saas_soporte_dante_mensajes')){derived++;return [[],[]];}
        if(sql.startsWith('UPDATE saas_soporte_dante SET canal=')){state.canal=p[0];state.pendiente='';state.lease_token=null;return [[],[]];}
        if(sql.startsWith('UPDATE saas_soporte_tickets'))return [[],[]];
        if(sql.startsWith('INSERT INTO auditoria')){audited++;return [[],[]];}
        throw new Error('SQL inesperado: '+sql);
      }
    };
    (pool as any).getConnection=async()=>fake;
    try{
      mode='normal';await procesarTicketDante('1');assert.equal(inserted,1);assert.equal(derived,1);assert.equal(audited,1);assert.equal(state.canal,'DANTE');
      state={canal:'DANTE',pendiente:'15',lease_token:null};mode='offline';await procesarTicketDante('1');assert.equal(inserted,2);assert.equal(state.canal,'HUMANO');
      state={canal:'DANTE',pendiente:'15',lease_token:null};mode='normal';onReply=()=>{state.canal='HUMANO';state.lease_token=null;};await procesarTicketDante('1');assert.equal(inserted,2);assert.equal(audited,2);
    }finally{pool.getConnection=original;}

  }finally{await pool.end();server.close();await once(server,'close');}
});
