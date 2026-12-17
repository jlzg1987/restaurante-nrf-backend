import assert from 'node:assert/strict';
import {test} from 'node:test';
import {authorized,serviceOrigin} from '../src/modules/dante/transport';
import {decideLocal,validReply} from '../src/modules/dante/support-policy';
test('clave inválida y transporte inseguro',()=>{
 const key='a'.repeat(64);
 for(const value of [undefined,null,'',key+'x','b'.repeat(64),[key]]) assert.equal(authorized(key,value),false);
 assert.equal(authorized(key,key),true);
 for(const url of ['http://example.com','https://user:pass@example.com','https://example.com/path','https://example.com/#x']) assert.throws(()=>serviceOrigin(url));
});
test('datos sensibles, evidencias y escalamiento',()=>{
 const base={enabled:true,priority:'NORMAL',turns:0,expired:false};
 for(const cuerpo of ['Mi número es 099 123 4567','Mi contraseña es xyz','Mi correo es a@b.com']) assert.equal(decideLocal({...base,messages:[{cuerpo,imagen_mime:null}]}),'DATOS_SENSIBLES');
 assert.equal(decideLocal({...base,messages:[{cuerpo:'Hola',imagen_mime:'image/png'}]}),'EVIDENCIA');
 assert.equal(decideLocal({...base,messages:[{cuerpo:'Quiero un humano',imagen_mime:null}]}),'SOLICITUD_HUMANA');
});
test('rechazo de identidad o protocolo incorrectos',()=>{
 const base={ok:true,service:'dante-core',integration:'RESTAURANTE_NRF',protocol:'1',message:'Hola',escalate:false,reason:'SALUDO'};
 assert.equal(validReply(base),true);
 for(const patch of [{integration:'OTHER'},{protocol:'2'},{service:'fake'},{message:' '},{escalate:0}]) assert.equal(validReply({...base,...patch}),false);
});
