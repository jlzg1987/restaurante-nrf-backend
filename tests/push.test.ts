import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createECDH,randomBytes} from 'node:crypto';
import {validEndpoint,subscriptionSchema} from '../src/modules/push/validation';
import {notificationPayload} from '../src/modules/push/payload';

test('Web Push: allowlist de proveedores y protección de destinos internos',()=>{
 for(const endpoint of ['https://fcm.googleapis.com/fcm/send/abc','https://updates.push.services.mozilla.com/wpush/v2/abc','https://web.push.apple.com/QAA','https://db5.notify.windows.com/w/?token=abc'])assert.equal(validEndpoint(endpoint),true,endpoint);
 for(const endpoint of ['http://fcm.googleapis.com/send','https://127.0.0.1/path','https://169.254.169.254/token','https://fcm.googleapis.com.evil.invalid/send','https://fcm.googleapis.com@evil.invalid/path','https://fcm.googleapis.com:444/send','https://fcm.googleapis.com/send#x'])assert.equal(validEndpoint(endpoint),false,endpoint);
});
test('Web Push: valida claves del navegador y rechaza datos adicionales',()=>{
 const e=createECDH('prime256v1');e.generateKeys();
 const sub={endpoint:'https://fcm.googleapis.com/fcm/send/abc',keys:{p256dh:e.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
 assert.equal(subscriptionSchema.safeParse(sub).success,true);
 assert.equal(subscriptionSchema.safeParse({...sub,usuario_id:'2'}).success,false);
 assert.equal(subscriptionSchema.safeParse({...sub,keys:{...sub.keys,auth:'abc'}}).success,false);
 assert.equal(subscriptionSchema.safeParse({...sub,keys:{...sub.keys,p256dh:Buffer.alloc(65).toString('base64url')}}).success,false);
});
test('Web Push: identificador por empresa y aviso sin información financiera ni personal',()=>{
 const p=JSON.parse(notificationPayload('COMANDA_NUEVA','999','2'));
 assert.deepEqual(p,{title:'Restaurante NRF',body:'Nueva comanda. Abre la aplicación para consultar el aviso.',tag:'nrf-2-999'});
 assert.equal(JSON.parse(notificationPayload('<evil>','999','3')).body,'Nuevo aviso operativo. Abre la aplicación para consultar el aviso.');
});
