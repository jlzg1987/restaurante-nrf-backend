export class MarketplaceQuoteError extends Error {}
type Config={retiro:boolean;delivery:boolean;modo_tarifa:'FIJA'|'SECTOR';tarifa_centavos:number;minimo_centavos:number;sectores:{id:string;nombre:string;tarifa_centavos:number}[]};
type CatalogRow={id:unknown;plato_id:unknown;estacion_id:unknown;nombre:unknown;precio:unknown};
type Input={modalidad:'RETIRO'|'DELIVERY';sector_id?:string;items:{id:string;cantidad:number;precio_centavos:number}[];total_centavos:number};
function fail(message:string):never{throw new MarketplaceQuoteError(message);}
export function quote(cfg:Config,catalog:CatalogRow[],d:Input,rate:number){
 let fee=0,sector:null|Config['sectores'][number]=null;
 if(d.modalidad==='RETIRO'){if(!cfg.retiro||d.sector_id)fail('Retiro no disponible o sector inválido');}
 else{if(!cfg.delivery)fail('Delivery no disponible');if(cfg.modo_tarifa==='FIJA'){if(d.sector_id)fail('Sector inválido');fee=cfg.tarifa_centavos;}else{sector=cfg.sectores.find(s=>s.id===d.sector_id)||null;if(!sector) return fail('Seleccione un sector de entrega disponible');fee=sector.tarifa_centavos;}}
 const seen=new Set<string>();let subtotal=0;
 const items=d.items.map(i=>{if(seen.has(i.id))return fail('Plato duplicado');seen.add(i.id);const p=catalog.find(x=>String(x.id)===i.id);if(!p)return fail('Un plato ya no está disponible. Actualice la carta.');const n=Number(p.precio)*100,cents=Math.round(n);if(!Number.isSafeInteger(cents)||cents<0||Math.abs(n-cents)>0.00001||cents!==i.precio_centavos)return fail('El precio de un plato cambió. Actualice la carta.');subtotal+=cents*i.cantidad;return {menu_plato_id:i.id,plato_id:String(p.plato_id),estacion_id:p.estacion_id==null?null:String(p.estacion_id),nombre:String(p.nombre),cantidad:i.cantidad,precio_centavos:cents,precio:(cents/100).toFixed(2)};});
 const amount=subtotal+fee;
 if(subtotal<cfg.minimo_centavos)fail('No alcanza la compra mínima');
 if(!Number.isSafeInteger(amount)||amount<=0||amount>10000000)fail('Monto inválido');
 if(amount!==d.total_centavos)fail('El total cambió. Actualice la carta y las tarifas antes de pagar.');
 // Mismo criterio provisional de precios con IVA incluido que reservas B02.
 // No es una liquidación fiscal; B03.4/finanzas deberán clasificar el envío.
 const base=Math.round(amount/(1+rate/100));
 return {items,sector,subtotal,fee,amount,amountWithoutTax:rate===0?amount:0,amountWithTax:rate===0?0:base,tax:rate===0?0:amount-base};
}
