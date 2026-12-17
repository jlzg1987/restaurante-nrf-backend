// Fecha operativa de Ecuador continental, común a todos los canales.
export const fechaOperativa='DATE(UTC_TIMESTAMP()-INTERVAL 5 HOUR)';
// Los diarios anteriores conservan su día original sin migrar ni duplicar registros.
export function diasMenu(alias='m'){return `(CASE WHEN ${alias}.modalidad='DIARIO' AND ${alias}.dias_semana=0 AND ${alias}.fecha IS NOT NULL THEN (1 << WEEKDAY(${alias}.fecha)) ELSE ${alias}.dias_semana END)`;}
export function vigente(alias='m',fecha=fechaOperativa){return `(${alias}.activo=1 AND (${alias}.modalidad='PERMANENTE' OR (${alias}.modalidad IN ('DIARIO','PROGRAMADO') AND (${diasMenu(alias)} & (1 << WEEKDAY(${fecha})))<>0)))`;}
// Agotados por jornada; un diario recurrente vuelve a estar disponible en la siguiente jornada.
export function disponible(alias='m',item='mp',fecha=fechaOperativa){return `(${item}.disponible=1 OR ((${alias}.modalidad<>'DIARIO' OR ${item}.fecha_agotado IS NOT NULL) AND NOT (${item}.fecha_agotado <=> ${fecha})))`;}
