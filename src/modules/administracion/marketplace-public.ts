import {Router} from 'express';
import {rateLimit} from 'express-rate-limit';
import {rows} from '../../database/pool';
import {HttpError} from '../../shared/errors';
import {MARKETPLACE_KEY,marketplaceSchema} from './marketplace-config';
import {vigente,disponible} from './menu-vigencia';
export const marketplacePublic=Router();
marketplacePublic.use(rateLimit({windowMs:60000,limit:120,standardHeaders:true,legacyHeaders:false}));
marketplacePublic.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
const base=`SELECT CAST(e.id AS CHAR) empresa_id,CAST(s.id AS CHAR) sucursal_id,s.nombre sucursal,c.valor,(e.es_demo=1 OR COALESCE(JSON_CONTAINS(ss.plan_snapshot,JSON_QUOTE('delivery'),'$.modulos'),0)=1) permite_delivery,COALESCE(p.activo,0) payphone FROM configuraciones c JOIN empresas e ON e.id=c.empresa_id AND e.activo=1 JOIN sucursales s ON s.empresa_id=e.id AND s.id=c.sucursal_id AND s.activo=1 LEFT JOIN payphone_empresas p ON p.empresa_id=e.id LEFT JOIN saas_suscripciones ss ON ss.empresa_id=e.id WHERE (e.es_demo=1 OR (ss.estado IN ('PRUEBA','ACTIVA') AND ss.inicio<=UTC_TIMESTAMP(6) AND ss.vencimiento>UTC_TIMESTAMP(6) AND JSON_CONTAINS(ss.plan_snapshot,JSON_QUOTE('marketplace'),'$.modulos')=1)) AND c.clave=? AND JSON_UNQUOTE(JSON_EXTRACT(c.valor,'$.publicado'))='true'`;
function profile(r:Record<string,unknown>){
 try{const v=marketplaceSchema.safeParse(typeof r.valor==='string'?JSON.parse(r.valor):r.valor);if(!v.success||!v.data.publicado)return null;const d=v.data;return {empresa_id:String(r.empresa_id),sucursal_id:String(r.sucursal_id),sucursal:String(r.sucursal),nombre:d.nombre,descripcion:d.descripcion,imagen_url:d.imagen_url,direccion:d.direccion,horarios:d.horarios,retiro:d.retiro,delivery:d.delivery&&Number(r.permite_delivery)===1,modo_tarifa:d.modo_tarifa,tarifa_centavos:d.tarifa_centavos,minimo_centavos:d.minimo_centavos,sectores:d.delivery&&Number(r.permite_delivery)===1&&d.modo_tarifa==='SECTOR'?d.sectores:[],acepta_pedidos:d.acepta_pedidos&&(d.retiro||(d.delivery&&Number(r.permite_delivery)===1))&&Number(r.payphone)===1,pago_habilitado:process.env.B03_MARKETPLACE_PAYPHONE_ENABLE==='1'};}catch{return null;}
}
marketplacePublic.get('/restaurantes',async(_req,res)=>{const result=await rows(base+' ORDER BY e.nombre,s.nombre',[MARKETPLACE_KEY]);res.json({ok:true,data:result.map(profile).filter(Boolean)});});
marketplacePublic.get('/restaurantes/:empresa/:sucursal',async(req,res)=>{
 const {empresa,sucursal}=req.params;if(!/^[1-9][0-9]{0,19}$/.test(empresa)||!/^[1-9][0-9]{0,19}$/.test(sucursal))throw new HttpError(400,'Restaurante inválido');
 const [r]=await rows(base+' AND e.id=? AND s.id=?',[MARKETPLACE_KEY,empresa,sucursal]);const restaurante=r&&profile(r);if(!restaurante)throw new HttpError(404,'Restaurante no disponible');
 const menu=await rows(`SELECT CAST(mp.id AS CHAR) id,p.nombre,p.descripcion,p.imagen_url,cat.nombre categoria,m.nombre menu,CAST(m.id AS CHAR) menu_id,m.modalidad,mp.precio,(${disponible('m')} AND (mp.estacion_id IS NULL OR e.activo=1)) disponible FROM menus_platos mp JOIN menus_diarios m ON m.empresa_id=mp.empresa_id AND m.id=mp.menu_id JOIN platos p ON p.empresa_id=mp.empresa_id AND p.id=mp.plato_id JOIN categorias_menu cat ON cat.empresa_id=p.empresa_id AND cat.id=p.categoria_id LEFT JOIN estaciones e ON e.empresa_id=mp.empresa_id AND e.id=mp.estacion_id AND e.sucursal_id=m.sucursal_id WHERE m.empresa_id=? AND m.sucursal_id=? AND ${vigente('m')} AND p.activo=1 AND cat.activo=1 ORDER BY cat.nombre,m.nombre,p.nombre`,[empresa,sucursal]);
 res.json({ok:true,data:{restaurante,menu:menu.flatMap(p=>{const n=Number(p.precio)*100,c=Math.round(n);return Number.isSafeInteger(c)&&c>=0&&Math.abs(n-c)<0.00001?[{id:String(p.id),nombre:p.nombre,descripcion:p.descripcion,imagen_url:p.imagen_url,categoria:p.categoria,menu:p.menu,menu_id:String(p.menu_id),modalidad:p.modalidad,disponible:Number(p.disponible),precio_centavos:c}]:[];})}});
});
