export type HandoffReason='DESHABILITADO'|'PRIORIDAD_ALTA'|'EVIDENCIA'|'DATOS_SENSIBLES'|'SOLICITUD_HUMANA'|'LIMITE_TURNOS'|'TIEMPO_AGOTADO'|'DANTE_NO_DISPONIBLE'|'CONTEXTO_EXCESIVO';
export function decideLocal(input:{enabled:boolean;priority:string;messages:{cuerpo:string;imagen_mime:unknown}[];turns:number;expired:boolean}):HandoffReason|null {
  if(!input.enabled)return 'DESHABILITADO';
  if(input.priority==='ALTA')return 'PRIORIDAD_ALTA';
  if(input.expired)return 'TIEMPO_AGOTADO';
  if(input.turns>=4)return 'LIMITE_TURNOS';
  if(input.messages.some(m=>m.imagen_mime))return 'EVIDENCIA';
  const text=input.messages.map(m=>m.cuerpo).join('\n');
  if(input.messages.length===0||input.messages.length>5||text.length>4000)return 'CONTEXTO_EXCESIVO';
  const q=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if(/\b(humano|asesor|agente|persona|atencion humana|soporte humano)\b|hablar con (?:un |el )?(?:administrador|soporte)/.test(q))return 'SOLICITUD_HUMANA';
  // Heurística conservadora: no transmitir imágenes ni datos evidentemente sensibles.
  if(/\b(password|contrasena|token|api.?key|tarjeta|certificado|clave|ruc|cedula|correo|email)\b|@|(?:\d[\s-]*){7,}/.test(q))return 'DATOS_SENSIBLES';
  return null;
}
export function validReply(value:unknown):value is {message:string;escalate:boolean;reason:string} {
  if(!value||typeof value!=='object')return false;
  const v=value as Record<string,unknown>;
  return v.ok===true&&v.service==='dante-core'&&v.integration==='RESTAURANTE_NRF'&&v.protocol==='1'&&typeof v.message==='string'&&v.message.trim().length>0&&v.message.length<=4000&&typeof v.escalate==='boolean'&&typeof v.reason==='string'&&/^[A-Z_]{1,48}$/.test(v.reason);
}
