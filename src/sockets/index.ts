import { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { env } from '../config/env';
import { context,id,verify } from '../middlewares/auth';
import { changes,room } from './events';
export function sockets(server:HttpServer){
 const io=new Server(server,{cors:{origin:env.CORS_ORIGIN},allowRequest:(req,cb)=>cb(null,typeof req.headers.origin === 'string' && env.CORS_ORIGIN.includes(req.headers.origin)),maxHttpBufferSize:16384});
 io.use(async(socket,next)=>{try{const a=socket.handshake.auth;socket.data.ctx=await context(verify(String(a.token)),id.parse(a.empresaId),id.parse(a.sucursalId));next();}catch{next(new Error('Acceso denegado'));}});
 const publish=(x:{empresaId:string;sucursalId:string})=>{io.to(room(x)).emit('datos:cambio');};changes.on('committed',publish);
 server.once('close',()=>changes.off('committed',publish));
 io.on('connection',socket=>{const ctx=socket.data.ctx;void socket.join(room(ctx));socket.emit('conexion:lista',{ok:true});let checking=false;const timer=setInterval(async()=>{if(checking)return;checking=true;try{const uid=verify(String(socket.handshake.auth.token));await context(uid,ctx.empresaId,ctx.sucursalId);}catch{socket.emit('conexion:revocada');socket.disconnect(true);}finally{checking=false;}},15000);timer.unref();socket.on('disconnect',()=>clearInterval(timer));});return io;
}
