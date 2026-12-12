import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { transaction } from '../../database/pool';
import { env } from '../../config/env';
import { HttpError } from '../../shared/errors';
export const passwordReset=Router();
const emailSchema=z.string().trim().email().max(254).transform(v=>v.toLowerCase());
const requestSchema=z.object({email:emailSchema});
const resetSchema=z.object({email:emailSchema,code:z.string().regex(/^\d{6}$/),password:z.string().min(12).refine(v=>Buffer.byteLength(v)<=72)});
const digest=(id:string,code:string)=>createHmac('sha256',env.JWT_SECRET).update(`password-reset:${id}:${code}`).digest('hex');
const generic='Si el correo está registrado y activo, recibirás un código de recuperación.';
async function send(to:string,code:string){
 const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:env.MAIL_FROM,to:[to],subject:'Recupera tu contraseña | Restaurante NRF',text:`Tu código de recuperación es ${code}. Vence en 10 minutos. Si no solicitaste el cambio, ignora este correo.`,html:`<div style="font-family:Arial;background:#f5f6f3;padding:24px"><div style="max-width:520px;background:white;margin:auto;padding:28px;border-radius:16px"><strong style="color:#235e48">RESTAURANTE NRF</strong><h2>Recupera tu contraseña</h2><p>Utiliza este código para establecer una nueva contraseña.</p><div style="background:#183e30;color:white;text-align:center;padding:20px;font-size:32px;letter-spacing:8px;border-radius:12px">${code}</div><p>Vence en 10 minutos. No compartas este código.</p><p>Si no solicitaste este cambio, ignora este correo.</p></div></div>`}),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw new Error('Correo no enviado');
}
passwordReset.post('/request',rateLimit({windowMs:15*60*1000,limit:10}),async(req,res)=>{
 const {email}=requestSchema.parse(req.body);
 if(!env.RESEND_API_KEY||!env.MAIL_FROM)throw new HttpError(503,'Servicio de correo no disponible.');
 const code=String(randomInt(0,1000000)).padStart(6,'0');
 const entry=await transaction(async c=>{
  const [users]=await c.execute<RowDataPacket[]>('SELECT CAST(id AS CHAR) id FROM usuarios WHERE email=? AND activo=1 FOR UPDATE',[email]);const u=users[0];if(!u)return null;
  const id=String(u.id);const [old]=await c.execute<RowDataPacket[]>('SELECT sent_at > DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 60 SECOND) AS cooldown FROM recuperacion_password WHERE usuario_id=? FOR UPDATE',[id]);if(Number(old[0]?.cooldown||0))return null;
  const hash=digest(id,code);
  await c.execute('INSERT INTO recuperacion_password(usuario_id,code_hash,intentos,expires_at,sent_at) VALUES(?,?,0,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 10 MINUTE),UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE code_hash=VALUES(code_hash),intentos=0,expires_at=VALUES(expires_at),sent_at=VALUES(sent_at)',[id,hash]);return {id,hash};
 });
 if(entry){try{await send(email,code)}catch{await transaction(async c=>{await c.execute('DELETE FROM recuperacion_password WHERE usuario_id=? AND code_hash=?',[entry.id,entry.hash])});console.error('No se pudo enviar correo de recuperación');}}
 res.json({ok:true,message:generic});
});
passwordReset.post('/reset',rateLimit({windowMs:15*60*1000,limit:15}),async(req,res)=>{
 const b=resetSchema.parse(req.body);const hash=await bcrypt.hash(b.password,12);
 const ok=await transaction(async c=>{
  const [users]=await c.execute<RowDataPacket[]>('SELECT CAST(id AS CHAR) id FROM usuarios WHERE email=? AND activo=1 FOR UPDATE',[b.email]);const u=users[0];if(!u)return false;const id=String(u.id);
  const [pending]=await c.execute<RowDataPacket[]>('SELECT code_hash,intentos,expires_at > UTC_TIMESTAMP(6) AS vigente FROM recuperacion_password WHERE usuario_id=? FOR UPDATE',[id]);const p=pending[0];if(!p||!Number(p.vigente)||Number(p.intentos)>=5)return false;
  const expected=Buffer.from(String(p.code_hash),'hex'),actual=Buffer.from(digest(id,b.code),'hex');if(expected.length!==actual.length||!timingSafeEqual(expected,actual)){await c.execute('UPDATE recuperacion_password SET intentos=intentos+1 WHERE usuario_id=?',[id]);return false;}
  await c.execute('UPDATE usuarios SET password_hash=? WHERE id=?',[hash,id]);await c.execute('DELETE FROM recuperacion_password WHERE usuario_id=?',[id]);return true;
 });
 if(!ok)throw new HttpError(400,'Código inválido, vencido o sin intentos disponibles. Solicita uno nuevo si es necesario.');res.json({ok:true});
});
