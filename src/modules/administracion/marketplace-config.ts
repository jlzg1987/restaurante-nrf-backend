import {Router} from 'express';
import {z} from 'zod';
import type {RowDataPacket} from 'mysql2/promise';
import {requirePermission} from '../../middlewares/auth';
import {rows,transaction} from '../../database/pool';
import {audit} from '../auditoria/service';
import {HttpError} from '../../shared/errors';
import {marketplaceImagenUpload,validatePlatoImage} from './plato-imagenes';
export const MARKETPLACE_KEY='marketplace_b03';
const cents=z.number().int().min(0).max(10000000);
const text=(max:number)=>z.string().trim().max(max);
const sector=z.object({id:z.string().uuid(),nombre:text(160).min(1),tarifa_centavos:cents}).strict();
export const marketplaceSchema=z.object({publicado:z.boolean(),acepta_pedidos:z.boolean(),nombre:text(160).min(1),descripcion:text(1000),imagen_url:text(2000),direccion:text(500),horarios:text(500),retiro:z.boolean(),delivery:z.boolean(),modo_tarifa:z.enum(['FIJA','SECTOR']),tarifa_centavos:cents,minimo_centavos:cents,sectores:z.array(sector).max(50)}).strict().superRefine((d,c)=>{
 if(d.acepta_pedidos&&!d.publicado)c.addIssue({code:'custom',path:['acepta_pedidos'],message:'Publique el restaurante antes de aceptar pedidos'});
 if(d.acepta_pedidos&&!d.retiro&&!d.delivery)c.addIssue({code:'custom',path:['retiro'],message:'Habilite al menos una modalidad'});
 if(d.publicado&&(!d.direccion||!d.horarios))c.addIssue({code:'custom',path:['direccion'],message:'Complete dirección y horarios públicos'});
 if(d.delivery&&d.modo_tarifa==='SECTOR'&&!d.sectores.length)c.addIssue({code:'custom',path:['sectores'],message:'Agregue al menos un sector'});
 if(new Set(d.sectores.map(s=>s.nombre.normalize('NFKC').toLocaleLowerCase('es'))).size!==d.sectores.length||new Set(d.sectores.map(s=>s.id)).size!==d.sectores.length)c.addIssue({code:'custom',path:['sectores'],message:'No repita sectores'});
});
export const marketplaceConfig=Router();
marketplaceConfig.use(requirePermission('empresa.editar'),requirePermission('agenda.configurar'));
marketplaceConfig.use('/imagen',marketplaceImagenUpload);
marketplaceConfig.get('/',async(req,res)=>{
 const x=req.ctx!,[r]=await rows(`SELECT e.nombre empresa,s.nombre sucursal,s.direccion,c.valor,p.activo payphone FROM sucursales s JOIN empresas e ON e.id=s.empresa_id LEFT JOIN configuraciones c ON c.empresa_id=s.empresa_id AND c.sucursal_id=s.id AND c.clave=? LEFT JOIN payphone_empresas p ON p.empresa_id=e.id WHERE s.empresa_id=? AND s.id=?`,[MARKETPLACE_KEY,x.empresaId,x.sucursalId]);
 if(!r)throw new HttpError(404,'Sucursal no encontrada');
 const config=r.valor?(typeof r.valor==='string'?JSON.parse(r.valor):r.valor):{publicado:false,acepta_pedidos:false,nombre:String(r.empresa),descripcion:'',imagen_url:'',direccion:String(r.direccion??''),horarios:'',retiro:true,delivery:false,modo_tarifa:'FIJA',tarifa_centavos:0,minimo_centavos:0,sectores:[]};
 res.json({ok:true,data:{config,sucursal:r.sucursal,payphoneActivo:!!r.payphone}});
});
marketplaceConfig.put('/',async(req,res)=>{
 const x=req.ctx!,parsed=marketplaceSchema.safeParse(req.body);if(!parsed.success)throw new HttpError(400,parsed.error.issues[0]?.message||'Datos inválidos');const d=parsed.data;
 if(d.imagen_url){if(!d.imagen_url.startsWith('/uploads/'))throw new HttpError(400,'Seleccione una fotografía del VPS');validatePlatoImage(d.imagen_url,x.empresaId);}
 await transaction(async c=>{
  const [branch]=await c.execute<RowDataPacket[]>('SELECT id FROM sucursales WHERE empresa_id=? AND id=? AND activo=1 FOR UPDATE',[x.empresaId,x.sucursalId]);if(!branch.length)throw new HttpError(404,'Sucursal no encontrada');
  if(d.acepta_pedidos){const [pay]=await c.execute<RowDataPacket[]>('SELECT activo FROM payphone_empresas WHERE empresa_id=?',[x.empresaId]);if(!pay[0]?.activo)throw new HttpError(409,'Habilite PayPhone de la empresa antes de aceptar pedidos');}
  const [old]=await c.execute<RowDataPacket[]>('SELECT valor FROM configuraciones WHERE empresa_id=? AND sucursal_id=? AND clave=? FOR UPDATE',[x.empresaId,x.sucursalId,MARKETPLACE_KEY]);
  await c.execute('INSERT INTO configuraciones(empresa_id,sucursal_id,clave,valor) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE valor=VALUES(valor)',[x.empresaId,x.sucursalId,MARKETPLACE_KEY,JSON.stringify(d)]);
  await audit(c,x,'CONFIGURAR','configuraciones',null,old[0]?.valor??null,{clave:MARKETPLACE_KEY,...d});
 });res.json({ok:true,data:d});
});
