import { env } from '../../config/env';
import { probePeer, validKey } from './transport';

export function verificarDanteCore() {
  if (!validKey(env.DANTE_NRF_SERVICE_KEY) || env.DANTE_NRF_SERVICE_KEY === env.RESTAURANTE_NRF_SERVICE_KEY) {
    throw new Error('CONNECTOR_NOT_CONFIGURED');
  }
  return probePeer(env.DANTE_CORE_BASE_URL,env.DANTE_NRF_SERVICE_KEY,'/api/v1/internal/restaurante-nrf/health','dante-core');
}

import { serviceOrigin } from './transport';
import { validReply } from './support-policy';

export async function consultarSoporteDante(message:string,category:string) {
  if(!validKey(env.DANTE_NRF_SERVICE_KEY)||env.DANTE_NRF_SERVICE_KEY===env.RESTAURANTE_NRF_SERVICE_KEY)throw new Error('CONNECTOR_NOT_CONFIGURED');
  const origin=serviceOrigin(env.DANTE_CORE_BASE_URL);
  const response=await fetch(new URL('/api/v1/internal/restaurante-nrf/support/message',origin),{
    method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json','X-Dante-Service-Key':env.DANTE_NRF_SERVICE_KEY},
    body:JSON.stringify({message,category}),signal:AbortSignal.timeout(7000),redirect:'error'
  });
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json')){await response.body?.cancel();throw new Error('DANTE_SUPPORT_UNAVAILABLE');}
  const reader=response.body?.getReader();if(!reader)throw new Error('INVALID_SUPPORT_REPLY');
  const chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>24000){await reader.cancel();throw new Error('INVALID_SUPPORT_REPLY');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const data:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!validReply(data))throw new Error('INVALID_SUPPORT_REPLY');
  return {message:data.message.trim(),escalate:data.escalate,reason:data.reason};
}
