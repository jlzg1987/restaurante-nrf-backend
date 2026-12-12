// Fecha operativa de Ecuador continental, común a todos los canales.
export const fechaOperativa='DATE(UTC_TIMESTAMP()-INTERVAL 5 HOUR)';
export function vigente(alias='m'){return `(${alias}.activo=1 AND ((${alias}.modalidad='DIARIO' AND ${alias}.fecha=${fechaOperativa}) OR ${alias}.modalidad='PERMANENTE' OR (${alias}.modalidad='PROGRAMADO' AND (${alias}.dias_semana & (1 << WEEKDAY(${fechaOperativa})))<>0)))`;}
export function disponible(alias='m',item='mp'){return `(${item}.disponible=1 OR (${alias}.modalidad<>'DIARIO' AND NOT (${item}.fecha_agotado <=> ${fechaOperativa})))`;}
