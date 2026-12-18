// En la pantalla bloqueada no se revelan montos, clientes ni datos internos.
const names:Record<string,string> = {
  COMANDA_NUEVA:'Nueva comanda', COMANDA_WEB_NUEVA:'Nueva comanda web',
  LLAMAR_MESERO:'Solicitud de atención', PEDIDO_WEB_PAGADO:'Nueva venta web',
  PEDIDO_WEB_REVISION:'Pedido web por revisar', PEDIDO_MESERO:'Nuevo pedido de mesa',
};
export function notificationPayload(tipo:string,id:string,empresaId:string) {
  const readable = /^[A-Z0-9_]{1,80}$/.test(tipo)
    ? tipo.toLowerCase().replace(/_/g,' ').replace(/^./,s=>s.toUpperCase())
    : 'Nuevo aviso operativo';
  return JSON.stringify({title:'Restaurante NRF',body:(names[tipo]||readable)+'. Abre la aplicación para consultar el aviso.',tag:`nrf-${empresaId}-${id}`});
}
