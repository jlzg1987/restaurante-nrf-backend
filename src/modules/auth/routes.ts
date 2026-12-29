import {crearSucursalConBodega} from '../administracion/sucursal-alta';
import { randomInt, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { insert, rows, transaction } from '../../database/pool';
import { authenticate, token } from '../../middlewares/auth';
import { permissions } from '../administracion/permissions';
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

function slugify(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 88) || 'empresa';
}

async function uniqueSlug(c: PoolConnection, base: string) {
  let slug = base;
  let i = 2;
  for (;;) {
    const [hit] = await c.execute<RowDataPacket[]>('SELECT 1 FROM empresas WHERE slug=? LIMIT 1', [slug]);
    if (!hit.length) return slug;
    slug = `${base}-${i++}`.slice(0, 100);
  }
}

function code6() {
  return String(randomInt(0, 1000000)).padStart(6, '0');
}

function digitsOnly(value: string) {
  return value.replace(/\D/g, '');
}

function readRegistrationPayload(value: unknown): Record<string, unknown> {
  const raw = Buffer.isBuffer(value) ? value.toString('utf8') : value;
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Formato de registro inválido');
  }
  return data as Record<string, unknown>;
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

async function seedPermissions(c: PoolConnection, empresaId: string, rolId: string) {
  for (const p of permissions) {
    await c.execute('INSERT INTO permisos(codigo) VALUES(?) ON DUPLICATE KEY UPDATE codigo=codigo', [p]);
    await c.execute('INSERT INTO roles_permisos(empresa_id,rol_id,permiso_id) SELECT ?,?,id FROM permisos WHERE codigo=?', [empresaId, rolId, p]);
  }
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
  const [row] = await rows('SELECT ticket,email,payload_json,verified_at FROM registro_verificaciones WHERE ticket=? AND email=? LIMIT 1', [b.ticket, b.email]);
  if (!row || row.verified_at) throw new HttpError(404, 'No se encontró un registro pendiente para ese correo.');
  const payload = readRegistrationPayload(row.payload_json) as { adminNombre?: string };
  const verificationCode = code6();
  const codeHash = await bcrypt.hash(verificationCode, 10);
  await transaction(async (c) => {
    await c.execute('UPDATE registro_verificaciones SET code_hash=?, intentos=0, expires_at=DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 10 MINUTE), sent_at=UTC_TIMESTAMP(6) WHERE ticket=?', [codeHash, b.ticket]);
  });
  await sendVerificationEmail(b.email, payload.adminNombre || 'Administrador', verificationCode);
  res.json({ ok: true, message: 'Código reenviado.' });
});

auth.post('/register/verify', rateLimit({ windowMs: 15 * 60 * 1000, limit: 15 }), async (req, res) => {
  const b = verifyBody.parse(req.body);
  const [pending] = await rows('SELECT ticket,email,payload_json,code_hash,intentos,expires_at,verified_at FROM registro_verificaciones WHERE ticket=? LIMIT 1', [b.ticket]);
  if (!pending || pending.verified_at) throw new HttpError(404, 'El registro pendiente no existe o ya fue utilizado.');
  if (new Date(String(pending.expires_at)).getTime() < Date.now()) throw new HttpError(410, 'El código venció. Solicita uno nuevo.');
  if (Number(pending.intentos || 0) >= 5) throw new HttpError(429, 'Se agotaron los intentos permitidos. Solicita un nuevo código.');
  const valid = await bcrypt.compare(b.code, String(pending.code_hash));
  if (!valid) {
    await transaction(async (c) => {
      await c.execute('UPDATE registro_verificaciones SET intentos=intentos+1 WHERE ticket=?', [b.ticket]);
    });
    throw new HttpError(400, 'Código incorrecto.');
  }

  const payload = readRegistrationPayload(pending.payload_json) as {
    empresaNombre: string;
    empresaTipo: string;
    ruc: string;
    sucursalNombre: string;
    direccion: string;
    adminNombre: string;
    email: string;
    telefono: string;
    passwordHash: string;
    aceptaTerminos: boolean;
    aceptaPrivacidad: boolean;
    ip: string | null;
    userAgent: string | null;
  };

  const result = await transaction(async (c) => {
    const [dupe] = await c.execute<RowDataPacket[]>('SELECT 1 FROM usuarios WHERE email=? LIMIT 1', [payload.email]);
    if (dupe.length) throw new HttpError(409, 'Ese correo ya fue registrado.');

    const empresaSlug = await uniqueSlug(c, slugify(payload.empresaNombre));
    const empresaId = await insert(c, 'INSERT INTO empresas(nombre,ruc,slug) VALUES(?,?,?)', [payload.empresaNombre, payload.ruc || null, empresaSlug]);
    const {sucursalId,bodegaId} = await crearSucursalConBodega(c, empresaId, payload.sucursalNombre, payload.direccion || null);
    const usuarioId = await insert(c, 'INSERT INTO usuarios(nombre,email,password_hash) VALUES(?,?,?)', [payload.adminNombre, payload.email, payload.passwordHash]);
    const miembroId = await insert(c, 'INSERT INTO miembros(empresa_id,usuario_id) VALUES(?,?)', [empresaId, usuarioId]);
    const rolId = await insert(c, 'INSERT INTO roles(empresa_id,nombre,descripcion) VALUES(?,?,?)', [empresaId, 'Administrador', `Rol inicial de ${payload.empresaTipo || 'Restaurante'}`]);
    await seedPermissions(c, empresaId, rolId);
    await c.execute('INSERT INTO miembros_roles(empresa_id,miembro_id,rol_id,sucursal_id) VALUES(?,?,?,?)', [empresaId, miembroId, rolId, sucursalId]);
    await c.execute('INSERT INTO configuraciones(empresa_id,sucursal_id,clave,valor) VALUES(?,?,?,CAST(? AS JSON))', [empresaId, sucursalId, 'registro_inicial', JSON.stringify({ empresaTipo: payload.empresaTipo, telefono: payload.telefono, verificadoCorreo: true })]);
    await c.execute('INSERT INTO consentimientos_legales (empresa_id,usuario_id,tipo,version,ip,user_agent) VALUES (?,?,?,?,?,?),(?,?,?,?,?,?)', [empresaId, usuarioId, 'terminos', '1.0', payload.ip, payload.userAgent, empresaId, usuarioId, 'privacidad', '1.0', payload.ip, payload.userAgent]);
    await c.execute('INSERT INTO auditoria (empresa_id,sucursal_id,miembro_id,accion,entidad,entidad_id,nuevo,motivo) VALUES (?,?,?,?,?,?,?,?)', [empresaId, sucursalId, miembroId, 'registro.publico', 'empresas', empresaId, JSON.stringify({ empresa: payload.empresaNombre, email: payload.email, empresaTipo: payload.empresaTipo, bodegaId }), 'Registro inicial desde la web pública']);
    await c.execute('UPDATE registro_verificaciones SET verified_at=UTC_TIMESTAMP(6) WHERE ticket=?', [b.ticket]);
    return { empresaId, sucursalId, usuarioId, nombre: payload.adminNombre, email: payload.email };
  });

  res.json({ ok: true, token: token(result.usuarioId), usuario: { id: result.usuarioId, nombre: result.nombre, email: result.email }, empresaId: result.empresaId, sucursalId: result.sucursalId });
});
