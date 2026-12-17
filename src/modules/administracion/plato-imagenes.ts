import {Router} from 'express';
import multer from 'multer';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {env} from '../../config/env';
import {HttpError} from '../../shared/errors';
import {requirePermission} from '../../middlewares/auth';

const root=resolve(process.env.PLATOS_UPLOAD_DIR || (env.NODE_ENV==='production'?'/var/lib/restaurante-nrf/uploads':join(process.cwd(),'uploads')));
const maxBytes=5*1024*1024;
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:maxBytes,files:1,fields:0,parts:2}}).single('imagen');
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
function dimensionsOk(w:number,h:number){return w>0&&h>0&&w<=8192&&h<=8192&&w*h<=40_000_000;}
// Validate container signature, structure and dimensions; never trust filename or MIME alone.
function imageFormat(b:Buffer):'png'|'jpg'|null{
 if(b.length>=45&&b.subarray(0,8).equals(pngSignature)){
  let pos=8,header=false,data=false;
  while(pos+12<=b.length){const size=b.readUInt32BE(pos),type=b.toString('ascii',pos+4,pos+8),end=pos+12+size;if(end>b.length)return null;
   if(!header){if(type!=='IHDR'||size!==13||!dimensionsOk(b.readUInt32BE(pos+8),b.readUInt32BE(pos+12)))return null;header=true;}
   else if(type==='IHDR')return null;
   if(type==='IDAT')data=true;
   if(type==='IEND')return size===0&&data&&end===b.length?'png':null;
   pos=end;
  }return null;
 }
 if(b.length<12||b[0]!==0xff||b[1]!==0xd8||b[b.length-2]!==0xff||b[b.length-1]!==0xd9)return null;
 let pos=2,frame=false;
 while(pos+4<=b.length){if(b[pos++]!==0xff)return null;while(pos<b.length&&b[pos]===0xff)pos++;const marker=b[pos++];if(marker===undefined||pos+2>b.length)return null;
  const size=b.readUInt16BE(pos);if(size<2||pos+size>b.length)return null;
  if([0xc0,0xc1,0xc2].includes(marker)){if(size<8||!dimensionsOk(b.readUInt16BE(pos+5),b.readUInt16BE(pos+3)))return null;frame=true;}
  if(marker===0xda)return frame&&size>=6&&pos+size<b.length-2?'jpg':null;
  pos+=size;
 }return null;
}
export const platoImagenUpload=Router();
export const marketplaceImagenUpload=Router();
function receiveImage(req:import('express').Request,res:import('express').Response,next:import('express').NextFunction){
 upload(req,res,err=>{if(err)return next(new HttpError(err.code==='LIMIT_FILE_SIZE'?413:400,err.code==='LIMIT_FILE_SIZE'?'La fotografía supera 5 MB':'Envíe una sola fotografía JPG o PNG'));next();});
}
platoImagenUpload.post('/',(req,res,next)=>{
 if(!req.ctx?.permisos.has('platos.crear')&&!req.ctx?.permisos.has('platos.editar'))return next(new HttpError(403,'Permiso insuficiente para subir fotografías'));
 next();
},receiveImage,saveImage);
marketplaceImagenUpload.post('/',requirePermission('empresa.editar'),requirePermission('agenda.configurar'),receiveImage,saveImage);
async function saveImage(req:import('express').Request,res:import('express').Response){
 const file=req.file;if(!file)throw new HttpError(400,'Seleccione una fotografía');
 const ext=imageFormat(file.buffer);if(!ext||!(/\.(jpe?g|png)$/i.test(file.originalname))||(ext==='png'?!/\.png$/i.test(file.originalname):!/\.jpe?g$/i.test(file.originalname)))throw new HttpError(400,'Fotografía JPG o PNG inválida o dimensiones excesivas');
 const empresa=req.ctx!.empresaId;const directory=join(root,`empresa-${empresa}`,'platos');
 await mkdir(directory,{recursive:true,mode:0o750});const name=`${randomUUID()}.${ext}`;
 await writeFile(join(directory,name),file.buffer,{flag:'wx',mode:0o640});
 res.status(201).json({ok:true,data:{imagen_url:`/uploads/empresa-${empresa}/platos/${name}`}});
}
export const platoImagenPublic=Router();
platoImagenPublic.get('/:empresa/platos/:archivo',(req,res,next)=>{
 const {empresa,archivo}=req.params;
 if(!/^empresa-[1-9][0-9]{0,19}$/.test(empresa)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/.test(archivo))return next(new HttpError(404,'Imagen no encontrada'));
 res.set({'Cross-Origin-Resource-Policy':'cross-origin','X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=31536000, immutable'});
 res.type(archivo.endsWith('.png')?'image/png':'image/jpeg');
 res.sendFile(join(root,empresa,'platos',archivo),{dotfiles:'deny'},err=>{if(err&&!res.headersSent)next(new HttpError(404,'Imagen no encontrada'));});
});
export function validatePlatoImage(value:unknown,empresa:string){
 if(typeof value==='string'&&value.startsWith('/uploads/')&&!new RegExp(`^/uploads/empresa-${empresa}/platos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png)$`).test(value))throw new HttpError(400,'La fotografía no pertenece a esta empresa');
}
