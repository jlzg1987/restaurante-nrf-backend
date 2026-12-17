import {randomUUID} from 'node:crypto';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import {env} from '../../config/env';
import {rows,transaction,insert} from '../../database/pool';
import {audit} from '../auditoria/service';
import {consultarSoporteDante} from './client';
import {decideLocal} from './support-policy';

const q=async(c:PoolConnection,sql:string,params:(string|number|null)[]) => (await c.execute<RowDataPacket[]>(sql,params))[0];
const terminal=(estado:string)=>['RESUELTO','CERRADO'].includes(estado);

// All three helpers are called under the parent ticket lock, in the same transaction as the user message.
export async function inicializarDante(c:PoolConnection,ticket:string,message:string):Promise<boolean>{
  if(!env.DANTE_SUPPORT_ENABLED)return false;
  await c.execute("INSERT INTO saas_soporte_dante(ticket_id,canal,pendiente_id,pendiente_en) VALUES(?,'DANTE',?,UTC_TIMESTAMP(6))",[ticket,message]);
  return true;
}
export async function transferirHumano(c:PoolConnection,ticket:string,reason:string):Promise<void>{
  await c.execute("UPDATE saas_soporte_dante SET canal='HUMANO',pendiente_id=NULL,pendiente_en=NULL,lease_token=NULL,lease_hasta=NULL,motivo=? WHERE ticket_id=? AND canal='DANTE'",[reason,ticket]);
}
export async function encolarDante(c:PoolConnection,ticket:string,message:string):Promise<boolean>{
  if(!env.DANTE_SUPPORT_ENABLED){await transferirHumano(c,ticket,'DESHABILITADO');return false;}
  const [d]=await q(c,'SELECT canal FROM saas_soporte_dante WHERE ticket_id=? FOR UPDATE',[ticket]);
  if(d?.canal!=='DANTE')return false;
  // Invalidate a previous lease so no reply to stale text is delivered.
  await c.execute('UPDATE saas_soporte_dante SET pendiente_id=?,pendiente_en=UTC_TIMESTAMP(6),lease_token=NULL,lease_hasta=NULL WHERE ticket_id=?',[message,ticket]);
  return true;
}
type Job={ticket:string;message:string;token:string;category:string;priority:string;turns:number;expired:boolean;messages:{cuerpo:string;imagen_mime:unknown}[]};
async function claim(ticket:string):Promise<Job|null>{
  return transaction(async c=>{
    const [t]=await q(c,'SELECT estado,categoria,prioridad FROM saas_soporte_tickets WHERE id=? FOR UPDATE',[ticket]);
    if(!t||terminal(t.estado))return null;
    const [d]=await q(c,"SELECT *,CAST(pendiente_id AS CHAR) mensaje,CAST(procesada_id AS CHAR) procesada,pendiente_en<UTC_TIMESTAMP(6)-INTERVAL 60 SECOND vencida FROM saas_soporte_dante WHERE ticket_id=? AND canal='DANTE' AND pendiente_id IS NOT NULL AND (lease_hasta IS NULL OR lease_hasta<=UTC_TIMESTAMP(6)) FOR UPDATE",[ticket]);
    if(!d)return null;
    const token=randomUUID();
    await c.execute('UPDATE saas_soporte_dante SET lease_token=?,lease_hasta=UTC_TIMESTAMP(6)+INTERVAL 30 SECOND WHERE ticket_id=?',[token,ticket]);
    // Only tenant messages in this ticket, not attachments, people, or IDs sent to Dante.
    const data=await q(c,"SELECT cuerpo,imagen_mime FROM saas_soporte_mensajes WHERE ticket_id=? AND origen='EMPRESA' AND id>? AND id<=? ORDER BY id LIMIT 6",[ticket,String(d.procesada),String(d.mensaje)]);
    return {ticket,message:String(d.mensaje),token,category:String(t.categoria),priority:String(t.prioridad),turns:Number(d.turnos),expired:!!Number(d.vencida),messages:data.map(m=>({cuerpo:String(m.cuerpo),imagen_mime:m.imagen_mime}))};
  });
}
type Reply={message:string;escalate:boolean;reason:string;type:'DANTE'|'SISTEMA'};
function fallback(reason:string):Reply{
  return {message:'Tu solicitud se ha transferido al equipo de soporte de Restaurante NRF. Continuarán por esta misma conversación.',escalate:true,reason,type:'SISTEMA'};
}
export function isCurrentJob(input:{terminal:boolean;canal:unknown;pending:unknown;lease:unknown;jobMessage:string;jobToken:string}):boolean {
  return !input.terminal&&input.canal==='DANTE'&&String(input.pending)===input.jobMessage&&input.lease===input.jobToken;
}
async function finish(job:Job,reply:Reply){
  await transaction(async c=>{
    const [t]=await q(c,'SELECT estado,empresa_id,sucursal_id FROM saas_soporte_tickets WHERE id=? FOR UPDATE',[job.ticket]);
    if(!t)return;
    const [d]=await q(c,'SELECT canal,CAST(pendiente_id AS CHAR) pendiente,lease_token FROM saas_soporte_dante WHERE ticket_id=? FOR UPDATE',[job.ticket]);
    if(!d||!isCurrentJob({terminal:terminal(t.estado),canal:d.canal,pending:d.pendiente,lease:d.lease_token,jobMessage:job.message,jobToken:job.token}))return;
    // Verify that the source message is still a tenant-authored message of this ticket.
    const [source]=await q(c,"SELECT id FROM saas_soporte_mensajes WHERE id=? AND ticket_id=? AND origen='EMPRESA'",[job.message,job.ticket]);
    if(!source){await transferirHumano(c,job.ticket,'ORIGEN_INVALIDO');await c.execute('UPDATE saas_soporte_tickets SET no_leido_soporte=1 WHERE id=?',[job.ticket]);return;}
    const message=await insert(c,"INSERT INTO saas_soporte_mensajes(ticket_id,origen,autor,cuerpo,imagen_mime,imagen) VALUES(?,'SOPORTE',?,?,NULL,NULL)",[job.ticket,reply.type==='DANTE'?'Dante':'Sistema',reply.message]);
    await c.execute('INSERT INTO saas_soporte_dante_mensajes(mensaje_id,ticket_id,solicitud_id,tipo,motivo) VALUES(?,?,?,?,?)',[message,job.ticket,job.message,reply.type,reply.reason]);
    await c.execute('UPDATE saas_soporte_dante SET canal=?,procesada_id=?,pendiente_id=NULL,pendiente_en=NULL,lease_token=NULL,lease_hasta=NULL,turnos=turnos+1,motivo=? WHERE ticket_id=?',[reply.escalate?'HUMANO':'DANTE',job.message,reply.reason,job.ticket]);
    await c.execute('UPDATE saas_soporte_tickets SET no_leido_empresa=1,no_leido_soporte=?,actualizado_en=UTC_TIMESTAMP(6) WHERE id=?',[reply.escalate?1:0,job.ticket]);
    await audit(c,{empresaId:String(t.empresa_id),sucursalId:String(t.sucursal_id),miembroId:null},reply.escalate?'soporte.dante_escalar':'soporte.dante_responder','soporte',job.ticket,null,{actor:reply.type,mensaje_id:message,solicitud_id:job.message,motivo:reply.reason});
  });
}
export async function procesarTicketDante(ticket:string){
  const job=await claim(ticket);if(!job)return;
  const reason=decideLocal({enabled:env.DANTE_SUPPORT_ENABLED,priority:job.priority,messages:job.messages,turns:job.turns,expired:job.expired});
  let reply:Reply;
  if(reason)reply=fallback(reason);
  else {
    try{const result=await consultarSoporteDante(job.messages.map(m=>m.cuerpo).join('\n'),job.category);reply={...result,type:'DANTE'};}
    catch{reply=fallback('DANTE_NO_DISPONIBLE');}
  }
  await finish(job,reply);
}
export function startDanteSupportWorker(){
  let closed=false,running=false;
  const tick=async()=>{
    if(closed||running)return;
    running=true;
    try{
      const batch=await rows("SELECT CAST(d.ticket_id AS CHAR) id FROM saas_soporte_dante d JOIN saas_soporte_tickets t ON t.id=d.ticket_id WHERE d.canal='DANTE' AND d.pendiente_id IS NOT NULL AND (d.lease_hasta IS NULL OR d.lease_hasta<=UTC_TIMESTAMP(6)) AND t.estado NOT IN ('CERRADO','RESUELTO') ORDER BY d.pendiente_en,d.ticket_id LIMIT 4");
      const results=await Promise.allSettled(batch.map(r=>procesarTicketDante(String(r.id))));
      if(results.some(r=>r.status==='rejected'))console.error('[Dante soporte] Trabajo pendiente; se recuperará al expirar la reserva.');
    }catch{console.error('[Dante soporte] Cola no disponible; revisar migración y conexión.');}
    finally{running=false;}
  };
  const timer=setInterval(()=>void tick(),2000);timer.unref();void tick();
  return ()=>{closed=true;clearInterval(timer);};
}
