import { pool } from '../../database/pool';
import type { RowDataPacket } from 'mysql2/promise';

// Fixed, aggregate-only queries. No tenant records, credentials or free-form SQL.
export const consultas = {
  empresas: `SELECT COUNT(*) total, COALESCE(SUM(activo=1),0) activas, COALESCE(SUM(activo=0),0) inactivas FROM empresas`,
  suscripciones: `SELECT COUNT(*) total, COALESCE(SUM(e.activo=1 AND s.estado='ACTIVA' AND s.inicio<=UTC_TIMESTAMP() AND s.vencimiento>UTC_TIMESTAMP()),0) activas, COALESCE(SUM(e.activo=1 AND s.estado='PRUEBA' AND s.inicio<=UTC_TIMESTAMP() AND s.vencimiento>UTC_TIMESTAMP()),0) pruebas, COALESCE(SUM(s.estado<>'CANCELADA' AND s.vencimiento<=UTC_TIMESTAMP()),0) vencidas FROM saas_suscripciones s JOIN empresas e ON e.id=s.empresa_id WHERE e.es_demo=0`,
  vencimientos: `SELECT COALESCE(SUM(s.vencimiento<=UTC_TIMESTAMP()+INTERVAL 7 DAY),0) dias7, COUNT(*) dias30 FROM saas_suscripciones s JOIN empresas e ON e.id=s.empresa_id WHERE e.es_demo=0 AND e.activo=1 AND s.estado IN ('ACTIVA','PRUEBA') AND s.inicio<=UTC_TIMESTAMP() AND s.vencimiento>UTC_TIMESTAMP() AND s.vencimiento<=UTC_TIMESTAMP()+INTERVAL 30 DAY`,
  cobros: `SELECT COUNT(*) pagos, COALESCE(SUM(p.monto_centavos),0) bruto_centavos, COALESCE(SUM(p.iva_centavos),0) iva_centavos FROM saas_payphone_pagos p JOIN empresas e ON e.id=p.empresa_id WHERE e.es_demo=0 AND p.estado IN ('CONFIRMADO','APLICADO') AND p.confirmado_en>=DATE_ADD(DATE_FORMAT(DATE_SUB(UTC_TIMESTAMP(),INTERVAL 5 HOUR),'%Y-%m-01'),INTERVAL 5 HOUR) AND p.confirmado_en<=UTC_TIMESTAMP()`,
  soporte: `SELECT COUNT(*) total, COALESCE(SUM(t.estado IN ('PENDIENTE','EN_ATENCION')),0) abiertos, COALESCE(SUM(t.estado IN ('PENDIENTE','EN_ATENCION') AND COALESCE(d.canal,'HUMANO')='HUMANO'),0) humanos, COALESCE(SUM(t.estado IN ('PENDIENTE','EN_ATENCION') AND d.canal='DANTE'),0) dante FROM saas_soporte_tickets t LEFT JOIN saas_soporte_dante d ON d.ticket_id=t.id`,
  respuestas: `SELECT COUNT(*) respuestas, COUNT(DISTINCT ticket_id) tickets FROM saas_soporte_dante_mensajes WHERE tipo='DANTE' AND creado_en>=DATE_ADD(DATE(DATE_SUB(UTC_TIMESTAMP(),INTERVAL 5 HOUR)),INTERVAL 5 HOUR) AND creado_en<=UTC_TIMESTAMP()`
} as const;
export type Consulta = keyof typeof consultas;
export function esConsulta(value: unknown): value is Consulta { return typeof value==='string' && Object.prototype.hasOwnProperty.call(consultas,value); }
export async function consultarAdministracion(tipo: Consulta) {
  const [rows] = await pool.query<RowDataPacket[]>({sql:consultas[tipo],timeout:3000});
  if (!rows[0]) throw new Error('EMPTY_RESULT');
  const data: Record<string,string> = {};
  for (const [key,value] of Object.entries(rows[0])) {
    const text=String(value);
    if (!/^\d+$/.test(text)) throw new Error('INVALID_METRIC');
    data[key]=text;
  }
  return data;
}
