// Ejecutar después de npm run build: node --test scripts/test-marketplace-quote.cjs
const {test}=require('node:test');const assert=require('node:assert/strict');
const {quote,MarketplaceQuoteError}=require('../dist/modules/administracion/marketplace-quote.js');
const cfg={retiro:true,delivery:true,modo_tarifa:'SECTOR',tarifa_centavos:300,minimo_centavos:350,sectores:[{id:'tachina',nombre:'Tachina',tarifa_centavos:400}]};
const catalog=[{id:'1',plato_id:'7',estacion_id:'3',nombre:'Caldo de gallina',precio:'5.00'},{id:'2',plato_id:'9',estacion_id:null,nombre:'Menestrón',precio:'4.00'}];
const d={modalidad:'DELIVERY',sector_id:'tachina',items:[{id:'1',cantidad:1,precio_centavos:500}],total_centavos:900};
const error=(fn,msg)=>assert.throws(fn,e=>e instanceof MarketplaceQuoteError&&e.message.includes(msg));
test('delivery Tachina: 5 + 4 = 9 USD; desglose de centavos exacto',()=>{const v=quote(cfg,catalog,d,15);assert.equal(v.amount,900);assert.equal(v.fee,400);assert.equal(v.subtotal,500);assert.equal(v.amountWithTax+v.tax+v.amountWithoutTax,900);assert.equal(v.items[0].plato_id,'7');});
test('retiro gratuito',()=>{const v=quote(cfg,catalog,{...d,modalidad:'RETIRO',sector_id:undefined,total_centavos:500},15);assert.equal(v.fee,0);assert.equal(v.amount,500);});
test('delivery tarifa fija',()=>{const v=quote({...cfg,modo_tarifa:'FIJA'},catalog,{...d,sector_id:undefined,total_centavos:800},15);assert.equal(v.amount,800);});
test('rechaza sector ajeno',()=>error(()=>quote(cfg,catalog,{...d,sector_id:'otro'},15),'sector'));
test('rechaza importe manipulado',()=>error(()=>quote(cfg,catalog,{...d,total_centavos:500},15),'total cambió'));
test('rechaza precio anterior',()=>error(()=>quote(cfg,catalog,{...d,items:[{id:'1',cantidad:1,precio_centavos:499}]},15),'precio'));
test('rechaza plato agotado/no disponible',()=>error(()=>quote(cfg,[],d,15),'no está disponible'));
test('rechaza platos duplicados',()=>error(()=>quote(cfg,catalog,{...d,items:[...d.items,...d.items]},15),'duplicado'));
test('compra mínima no incluye el envío',()=>error(()=>quote({...cfg,minimo_centavos:600},catalog,d,15),'mínima'));
test('delivery deshabilitado',()=>error(()=>quote({...cfg,delivery:false},catalog,d,15),'Delivery no disponible'));
test('retiro deshabilitado',()=>error(()=>quote({...cfg,retiro:false},catalog,{...d,modalidad:'RETIRO',sector_id:undefined,total_centavos:500},15),'Retiro no disponible'));
test('IVA cero y monto exacto con cantidades',()=>{const v=quote(cfg,catalog,{...d,items:[{id:'1',cantidad:2,precio_centavos:500},{id:'2',cantidad:1,precio_centavos:400}],total_centavos:1800},0);assert.equal(v.amountWithoutTax,1800);assert.equal(v.amountWithTax,0);assert.equal(v.tax,0);});
