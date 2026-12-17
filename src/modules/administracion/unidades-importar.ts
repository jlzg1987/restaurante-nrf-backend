import {Router} from 'express';
import {requirePermission} from '../../middlewares/auth';
import {rows,transaction,insert} from '../../database/pool';
import {audit} from '../auditoria/service';
const grupos={MASA:[['KG','Kilogramo'],['G','Gramo'],['LB','Libra'],['OZ','Onza']],VOLUMEN:[['L','Litro'],['ML','Mililitro'],['GAL','Galón'],['FLOZ','Onza líquida']],CONTEO:[['UN','Unidad'],['DOC','Docena'],['CAJ','Caja'],['PAQ','Paquete'],['FUN','Funda'],['SAC','Saco'],['BOT','Botella'],['LAT','Lata'],['BAL','Balde'],['POR','Porción'],['MAN','Manojo'],['BID','Bidón'],['ROL','Rollo'],['CUB','Cubeta'],['BAN','Bandeja']]} as const;
const catalogo=Object.entries(grupos).flatMap(([dimension,items])=>items.map(([codigo,nombre])=>({codigo,nombre,dimension})));
export const unidadesImportar=Router();
unidadesImportar.use(requirePermission('unidades_medida.leer'),requirePermission('unidades_medida.crear'));
unidadesImportar.get('/',async(req,res)=>{
 const x=req.ctx!;const existentes=await rows('SELECT codigo,nombre,dimension FROM unidades_medida WHERE empresa_id=?',[x.empresaId]);
 const mapa=new Map(existentes.map(r=>[String(r.codigo).trim().toUpperCase(),r]));
 res.json({ok:true,data:catalogo.map(u=>{const e=mapa.get(u.codigo);return {...u,estado:!e?'NUEVA':e.dimension===u.dimension?'EXISTENTE':'CONFLICTO'};})});
});
unidadesImportar.post('/',async(req,res)=>{
 const x=req.ctx!;
 const result=await transaction(async c=>{
  let creadas=0,omitidas=0;
  for(const u of catalogo){
   let rid:string;
   try{rid=await insert(c,'INSERT INTO unidades_medida (empresa_id,codigo,nombre,dimension) VALUES (?,?,?,?)',[x.empresaId,u.codigo,u.nombre,u.dimension]);}
   catch(e){if((e as {code?:string}).code==='ER_DUP_ENTRY'){omitidas++;continue;}throw e;}
   await audit(c,x,'CREAR','unidades_medida',rid,null,u);creadas++;
  }
  return {creadas,omitidas};
 });res.json({ok:true,...result});
});
