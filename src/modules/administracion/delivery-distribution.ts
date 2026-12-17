export type Commission={comisionModo:'NINGUNO'|'FIJO'|'PORCENTAJE';comisionValor:number};
export function distribution(fee:string,cfg:Commission){
 if(!/^\d{1,10}(\.\d{1,4})?$/.test(fee))throw new Error('Tarifa inválida');
 const [whole,fraction='']=fee.split('.');const units=BigInt(whole!)*10000n+BigInt(fraction.padEnd(4,'0'));const cents=(units+50n)/100n;
 const value=cfg.comisionModo==='NINGUNO'?0:cfg.comisionValor;
 if(!Number.isFinite(value)||value<0||value>1000000||(cfg.comisionModo==='PORCENTAJE'&&value>100))throw new Error('Comisión inválida');
 const basis=BigInt(Math.round(value*100));const raw=cfg.comisionModo==='PORCENTAJE'?(cents*basis+5000n)/10000n:basis;const admin=raw>cents?cents:raw;
 const decimal=(n:bigint)=>`${n/100n}.${String(n%100n).padStart(2,'0')}`;
 return {admin:decimal(admin),driver:decimal(cents-admin),value};
}
