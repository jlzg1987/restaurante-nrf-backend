import { randomInt, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { rows, transaction } from '../../database/pool';
import { authenticate, token } from '../../middlewares/auth';
import { readRegistrationPayload, verifyRegistration } from './registro-verificacion';
import { HttpError } from '../../shared/errors';
import { env } from '../../config/env';

import { passwordReset } from './password-reset';

import {repartidorMultiempresa} from '../administracion/repartidor-multiempresa';
export const auth = Router();
auth.use('/repartidor',repartidorMultiempresa);
auth.use('/password', passwordReset);
const dummy = bcrypt.hashSync('no-valid-user', 12);

const loginBody = z.object({
  email: z.string().email().max(254).transform((v) => v.toLowerCase()),
  password: z.string().min(1).max(72),
});

const registerBody = z.object({
  empresaNombre: z.string().min(2).max(160),
  empresaTipo: z.string().min(2).max(80).optional().default('Restaurante'),
  ruc: z.string().trim().max(20).optional().default(''),
  sucursalNombre: z.string().min(2).max(160),
  direccion: z.string().trim().max(500).optional().default(''),
  adminNombre: z.string().min(3).max(160),
  email: z.string().email().max(254).transform((v) => v.toLowerCase()),
  telefono: z.string().trim().max(30).optional().default(''),
  password: z.string().min(12).refine((v) => Buffer.byteLength(v) <= 72, 'La contraseña es demasiado larga para el algoritmo de seguridad.'),
  aceptaTerminos: z.literal(true),
  aceptaPrivacidad: z.literal(true),
});

const verifyBody = z.object({
  ticket: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
});

const resendBody = z.object({
  ticket: z.string().uuid(),
  email: z.string().email().max(254).transform((v) => v.toLowerCase()),
});

function code6() {
  return String(randomInt(0, 1000000)).padStart(6, '0');
}

function digitsOnly(value: string) {
  return value.replace(/\D/g, '');
}

async function sendVerificationEmail(to: string, name: string, code: string) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) throw new HttpError(500, 'El envío de correos aún no está configurado en el servidor.');
  const html = `
  <div style="background:#f5f6f3;padding:32px;font-family:Arial,sans-serif;color:#213128">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;padding:32px;border:1px solid #e6ebe7">
      <p style="margin:0 0 10px;color:#8b5c2d;font-size:12px;font-weight:700;letter-spacing:1.7px;">RESTAURANTE NRF</p>
      <h1 style="margin:0 0 12px;font-size:30px;line-height:1.1;">Verifica tu correo electrónico</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#4f5f56;">Hola ${escapeHtml(name)}. Usa este código para completar tu registro en Restaurante NRF.</p>
      <div style="margin:24px 0;padding:20px;border-radius:16px;background-color:#eff6f1;border:1px solid #aec9b9;color:#143829;text-align:center;white-space:nowrap;letter-spacing:4px;font-size:28px;font-weight:800;">${code}</div>
      <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#4f5f56;">Este código vence en 10 minutos. Revisa tu bandeja de entrada normal y también la carpeta de spam o correo no deseado.</p>
      <p style="margin:0;font-size:13px;color:#708078;">Si no solicitaste este registro, puedes ignorar este mensaje.</p>
    </div>
  </div>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [to],
      subject: 'Verifica tu correo en Restaurante NRF',
      text: `Tu código de verificación de Restaurante NRF es ${code}. Vence en 10 minutos. Si no solicitaste este registro, ignora este mensaje.`,
      html,
    }),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new HttpError(502, text || 'No se pudo enviar el correo de verificación.');
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[m] as string));
}

auth.post('/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 15 }), async (req, res) => {
  const b = loginBody.parse(req.body);
  const [u] = await rows('SELECT CAST(id AS CHAR) id,nombre,email,password_hash,activo FROM usuarios WHERE email=?', [b.email]);
  const valid = await bcrypt.compare(b.password, u?.password_hash ?? dummy);
  if (!u || !u.activo || !valid) throw new HttpError(401, 'Credenciales inválidas');
  res.json({ ok: true, token: token(String(u.id)), usuario: { id: u.id, nombre: u.nombre, email: u.email } });
});

auth.get('/me', authenticate, async (req, res) => {
  const [usuario] = await rows('SELECT CAST(id AS CHAR) id,nombre,email FROM usuarios WHERE id=?', [req.usuarioId!]);
  const accesos = await rows(`SELECT DISTINCT CAST(e.id AS CHAR) empresa_id,e.nombre empresa,CAST(s.id AS CHAR) sucursal_id,s.nombre sucursal FROM miembros m JOIN empresas e ON e.id=m.empresa_id AND e.activo=1 JOIN miembros_roles mr ON mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id JOIN sucursales s ON s.empresa_id=e.id AND s.id=mr.sucursal_id AND s.activo=1 WHERE m.usuario_id=? AND m.activo=1`, [req.usuarioId!]);
  res.json({ ok: true, usuario, accesos });
});

auth.post('/register/start', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }), async (req, res) => {
  const b = registerBody.parse(req.body);
  const [exists] = await rows('SELECT CAST(id AS CHAR) id FROM usuarios WHERE email=? LIMIT 1', [b.email]);
  if (exists) throw new HttpError(409, 'Ese correo ya se encuentra registrado.');

  const verificationCode = code6();
  const codeHash = await bcrypt.hash(verificationCode, 10);
  const ticket = randomUUID();
  const payload = {
    empresaNombre: b.empresaNombre.trim(),
    empresaTipo: b.empresaTipo.trim(),
    ruc: digitsOnly(b.ruc),
    sucursalNombre: b.sucursalNombre.trim(),
    direccion: b.direccion.trim(),
    adminNombre: b.adminNombre.trim(),
    email: b.email,
    telefono: b.telefono.trim(),
    passwordHash: await bcrypt.hash(b.password, 12),
    aceptaTerminos: b.aceptaTerminos,
    aceptaPrivacidad: b.aceptaPrivacidad,
    ip: req.ip || null,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 255) || null,
  };

  await transaction(async (c) => {
    await c.execute('DELETE FROM registro_verificaciones WHERE email=? OR ticket=?', [b.email, ticket]);
    await c.execute(
      `INSERT INTO registro_verificaciones (ticket,email,payload_json,code_hash,intentos,expires_at,sent_at)
       VALUES (?,?,?,?,0,DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 10 MINUTE),UTC_TIMESTAMP(6))`,
      [ticket, b.email, JSON.stringify(payload), codeHash],
    );
  });

  await sendVerificationEmail(b.email, b.adminNombre, verificationCode);
  res.status(201).json({ ok: true, ticket, email: b.email, message: 'Código enviado. Revisa tu correo normal y la carpeta de spam.' });
});

auth.post('/register/resend', rateLimit({ windowMs: 15 * 60 * 1000, limit: 6 }), async (req, res) => {
  const b = resendBody.parse(req.body);
  const verificationCode = code6();
  const codeHash = await bcrypt.hash(verificationCode, 10);
  const payload = await transaction(async (c) => {
    const [records] = await c.execute<RowDataPacket[]>('SELECT email,CAST(payload_json AS CHAR CHARACTER SET utf8mb4) AS payload_json,verified_at FROM registro_verificaciones WHERE ticket=? AND email=? FOR UPDATE', [b.ticket, b.email]);
    const row = records[0];
    if (!row || row.verified_at) throw new HttpError(404, 'No se encontró un registro pendiente para ese correo.');
    const data = readRegistrationPayload(row.payload_json, String(row.email));
    await c.execute('UPDATE registro_verificaciones SET code_hash=?, intentos=0, expires_at=DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 10 MINUTE), sent_at=UTC_TIMESTAMP(6) WHERE ticket=?', [codeHash, b.ticket]);
    return data;
  });
  await sendVerificationEmail(b.email, payload.adminNombre, verificationCode);
  res.json({ ok: true, message: 'Código reenviado.' });
});

auth.post('/register/verify', rateLimit({ windowMs: 15 * 60 * 1000, limit: 15 }), async (req, res) => {
  const b = verifyBody.parse(req.body);
  let stage = 'iniciar_transaccion';
  const reference = randomUUID();
  try {
    const result = await transaction(async (c) => {
      const value = await verifyRegistration(c, b, (name) => { stage = name; });
      stage = 'confirmar_transaccion';
      return value;
    });
    if (!result.ok) throw new HttpError(400, 'Código incorrecto.');
    stage = 'generar_sesion';
    res.json({ ok: true, token: token(result.usuarioId), usuario: { id: result.usuarioId, nombre: result.nombre, email: result.email }, empresaId: result.empresaId, sucursalId: result.sucursalId });
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.status === 422) console.warn('registro.verificar', { reference, stage, status: 422 });
      throw error;
    }
    const e = error as { code?: string; name?: string; errno?: number; sqlState?: string };
    // Never log payload, OTP, SQL parameters, email, password hashes or error messages.
    console.error('registro.verificar', { reference, stage, code: e.code || e.name, errno: e.errno, sqlState: e.sqlState });
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Registro duplicado. Si ya tienes una cuenta, inicia sesión.');
    throw new HttpError(500, 'No se pudo completar el registro. Referencia: ' + reference);
  }
});
