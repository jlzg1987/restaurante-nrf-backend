import {Router} from 'express';
import {requirePermission} from '../../middlewares/auth';
import {rows,transaction,insert} from '../../database/pool';
import {audit} from '../auditoria/service';
import type {RowDataPacket} from 'mysql2/promise';
const grupos: Array<[string,string,boolean,string[]]> = [
 ['Granos y harinas','KG',false,['Arroz','Harina de trigo','Lenteja','Fréjol','Avena','Fideos','Azúcar']],
 ['Carnes y mariscos','KG',true,['Pollo','Carne de res','Carne de cerdo','Pescado','Camarón','Calamar']],
 ['Vegetales y frutas','KG',true,['Tomate','Cebolla','Pimiento','Papa','Yuca','Zanahoria','Plátano verde','Limón','Ajo','Lechuga','Pepino','Aguacate','Cilantro']],
 ['Lácteos y huevos','L',true,['Leche','Crema de leche']],
 ['Lácteos y huevos','KG',true,['Queso','Mantequilla']],
 ['Lácteos y huevos','UN',true,['Huevo']],
 ['Aceites y salsas','L',false,['Aceite vegetal','Vinagre','Salsa de soya']],
 ['Condimentos','G',false,['Sal','Pimienta','Comino','Orégano','Achiote']],
 ['Bebidas','UN',false,['Agua embotellada','Gaseosa']],
 ['Empaques y desechables','UN',false,['Tarrina','Vaso desechable','Funda para llevar','Servilleta','Cubierto desechable']],
 ['Limpieza','L',false,['Detergente líquido','Desinfectante','Cloro']]
];
const catalogo=grupos.flatMap(([grupo,codigo,perecedero,nombres])=>nombres.map(nombre=>({grupo,codigo,perecedero,nombre})));
const normalizar=(v:unknown)=>String(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/\s+/g,' ').toLowerCase();
const dimensiones:Record<string,string>={KG:'MASA',G:'MASA',L:'VOLUMEN',UN:'CONTEO'};
function preparar(unidades:RowDataPacket[],insumos:RowDataPacket[]){
 const existentes=new Set(insumos.map(i=>normalizar(i.nombre)));
 const mapa=new Map(unidades.map(u=>[String(u.codigo).trim().toUpperCase(),u]));
 return catalogo.map(i=>{const u=mapa.get(i.codigo);return {...i,unidad_id:u&&u.dimension===dimensiones[i.codigo]?String(u.id):null,estado:existentes.has(normalizar(i.nombre))?'EXISTENTE':!u||u.dimension!==dimensiones[i.codigo]?'SIN_UNIDAD':'NUEVO'};});
}
export const insumosImportar=Router();
insumosImportar.use(requirePermission('insumos.leer'),requirePermission('insumos.crear'));
insumosImportar.get('/',async(req,res)=>{const x=req.ctx!;const u=await rows('SELECT id,codigo,dimension FROM unidades_medida WHERE empresa_id=?',[x.empresaId]);const i=await rows('SELECT nombre FROM insumos WHERE empresa_id=?',[x.empresaId]);res.json({ok:true,data:preparar(u,i)});});
insumosImportar.post('/',async(req,res)=>{const x=req.ctx!;const result=await transaction(async c=>{
 // Serializa las importaciones de la misma empresa.
 await c.execute('SELECT id FROM empresas WHERE id=? FOR UPDATE',[x.empresaId]);
 const [u]=await c.execute<RowDataPacket[]>('SELECT id,codigo,dimension FROM unidades_medida WHERE empresa_id=?',[x.empresaId]);
 const [i]=await c.execute<RowDataPacket[]>('SELECT nombre FROM insumos WHERE empresa_id=?',[x.empresaId]);
 let creadas=0,omitidas=0,sinUnidad=0;
 for(const item of preparar(u,i)){
  if(item.estado==='EXISTENTE'){omitidas++;continue;}
  if(!item.unidad_id){sinUnidad++;continue;}
  const data={nombre:item.nombre,unidad_id:item.unidad_id,perecedero:item.perecedero};
  const rid=await insert(c,'INSERT INTO insumos (empresa_id,unidad_id,nombre,perecedero) VALUES (?,?,?,?)',[x.empresaId,data.unidad_id,data.nombre,Number(data.perecedero)]);
  await audit(c,x,'CREAR','insumos',rid,null,data);creadas++;
 }
 return {creadas,omitidas,sinUnidad};
 });res.json({ok:true,...result});});
