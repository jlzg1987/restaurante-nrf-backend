import type { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { insert } from '../../database/pool';
import { HttpError } from '../../shared/errors';
import { permissions } from '../administracion/permissions';
import { crearSucursalConBodega } from '../administracion/sucursal-alta';

const payloadSchema = z.object({
  empresaNombre: z.string().min(1).max(160),
  empresaTipo: z.string().max(80).default('Restaurante'),
  ruc: z.string().max(20).default(''),
  sucursalNombre: z.string().min(1).max(160),
  direccion: z.string().max(500).default(''),
  adminNombre: z.string().min(1).max(160),
  email: z.string().email().max(254).transform(v => v.toLowerCase()),
  telefono: z.string().max(30).default(''),
  passwordHash: z.string().regex(/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/),
  aceptaTerminos: z.literal(true),
  aceptaPrivacidad: z.literal(true),
  ip: z.string().max(45).nullable().default(null),
  userAgent: z.string().max(255).nullable().default(null),
});

export function readRegistrationPayload(value: unknown, email: string) {
  let data = Buffer.isBuffer(value) ? value.toString('utf8') : value;
  // MySQL normally returns JSON objects; CAST guarantees text. Also accept
  // a legacy JSON string serialized twice, without altering the stored data.
  try {
    for (let i = 0; i < 2 && typeof data === 'string'; i++) data = JSON.parse(data);
  } catch {
    throw new HttpError(422, 'No se pudo recuperar el registro pendiente. Vuelve a iniciar el registro.');
  }
  const parsed = payloadSchema.safeParse(data);
  if (!parsed.success || parsed.data.email !== email.toLowerCase()) {
    throw new HttpError(422, 'No se pudo recuperar el registro pendiente. Vuelve a iniciar el registro.');
  }
  return parsed.data;
}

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

async function seedPermissions(c: PoolConnection, empresaId: string, rolId: string) {
  const keys = [...new Set(permissions)];
  await c.execute('INSERT INTO permisos(codigo) VALUES ' + keys.map(() => '(?)').join(',') +
    ' ON DUPLICATE KEY UPDATE codigo=codigo', keys);
  const [assigned] = await c.execute<ResultSetHeader>(
    'INSERT INTO roles_permisos(empresa_id,rol_id,permiso_id) SELECT ?,?,id FROM permisos WHERE codigo IN (' +
    keys.map(() => '?').join(',') + ')', [empresaId, rolId, ...keys]);
  if (assigned.affectedRows !== keys.length) throw new Error('Asignación incompleta de permisos');
}

// Caller must run within a transaction. A wrong OTP is returned, not thrown,
// so its attempt counter is committed instead of rolled back.
export async function verifyRegistration(c: PoolConnection, b: { ticket: string; code: string }, stage: (name: string) => void = () => {}) {
  stage('leer_pendiente');
  const [pendingRows] = await c.execute<RowDataPacket[]>(
    'SELECT ticket,email,CAST(payload_json AS CHAR CHARACTER SET utf8mb4) AS payload_json,code_hash,intentos,(expires_at<=UTC_TIMESTAMP(6)) AS vencido,verified_at FROM registro_verificaciones WHERE ticket=? FOR UPDATE',
    [b.ticket]);
  const pending = pendingRows[0];
  if (!pending || pending.verified_at) throw new HttpError(404, 'El registro pendiente no existe o ya fue utilizado. Si ya lo verificaste, inicia sesión.');
  if (Number(pending.vencido) === 1) throw new HttpError(410, 'El código venció. Solicita uno nuevo.');
  if (Number(pending.intentos || 0) >= 5) throw new HttpError(429, 'Se agotaron los intentos permitidos. Solicita un nuevo código.');
  stage('validar_codigo');
  if (!await bcrypt.compare(b.code, String(pending.code_hash))) {
    await c.execute('UPDATE registro_verificaciones SET intentos=intentos+1 WHERE ticket=?', [b.ticket]);
    return { ok: false as const };
  }
  stage('leer_payload');
  const payload = readRegistrationPayload(pending.payload_json, String(pending.email));
  stage('duplicados');
  const [dupe] = await c.execute<RowDataPacket[]>('SELECT 1 FROM usuarios WHERE email=? LIMIT 1', [payload.email]);
  if (dupe.length) throw new HttpError(409, 'Ese correo ya fue registrado.');

  stage('empresa');
  const empresaSlug = await uniqueSlug(c, slugify(payload.empresaNombre));
  const empresaId = await insert(c, 'INSERT INTO empresas(nombre,ruc,slug) VALUES(?,?,?)', [payload.empresaNombre, payload.ruc || null, empresaSlug]);
  stage('sucursal_bodega');
  const {sucursalId,bodegaId} = await crearSucursalConBodega(c, empresaId, payload.sucursalNombre, payload.direccion || null);
  stage('usuario');
  const usuarioId = await insert(c, 'INSERT INTO usuarios(nombre,email,password_hash) VALUES(?,?,?)', [payload.adminNombre, payload.email, payload.passwordHash]);
  stage('miembro_rol');
  const miembroId = await insert(c, 'INSERT INTO miembros(empresa_id,usuario_id) VALUES(?,?)', [empresaId, usuarioId]);
  const rolId = await insert(c, 'INSERT INTO roles(empresa_id,nombre,descripcion) VALUES(?,?,?)', [empresaId, 'Administrador', `Rol inicial de ${payload.empresaTipo || 'Restaurante'}`]);
  stage('permisos');
  await seedPermissions(c, empresaId, rolId);
  stage('asignar_rol');
  await c.execute('INSERT INTO miembros_roles(empresa_id,miembro_id,rol_id,sucursal_id) VALUES(?,?,?,?)', [empresaId, miembroId, rolId, sucursalId]);
  stage('configuracion');
  await c.execute('INSERT INTO configuraciones(empresa_id,sucursal_id,clave,valor) VALUES(?,?,?,CAST(? AS JSON))', [empresaId, sucursalId, 'registro_inicial', JSON.stringify({ empresaTipo: payload.empresaTipo, telefono: payload.telefono, verificadoCorreo: true })]);
  stage('consentimientos');
  await c.execute('INSERT INTO consentimientos_legales (empresa_id,usuario_id,tipo,version,ip,user_agent) VALUES (?,?,?,?,?,?),(?,?,?,?,?,?)', [empresaId, usuarioId, 'terminos', '1.0', payload.ip, payload.userAgent, empresaId, usuarioId, 'privacidad', '1.0', payload.ip, payload.userAgent]);
  stage('auditoria');
  await c.execute('INSERT INTO auditoria (empresa_id,sucursal_id,miembro_id,accion,entidad,entidad_id,nuevo,motivo) VALUES (?,?,?,?,?,?,?,?)', [empresaId, sucursalId, miembroId, 'registro.publico', 'empresas', empresaId, JSON.stringify({ empresa: payload.empresaNombre, email: payload.email, empresaTipo: payload.empresaTipo, bodegaId }), 'Registro inicial desde la web pública']);
  stage('marcar_verificado');
  await c.execute('UPDATE registro_verificaciones SET verified_at=UTC_TIMESTAMP(6) WHERE ticket=?', [b.ticket]);
  return { ok: true as const, empresaId, sucursalId, usuarioId, nombre: payload.adminNombre, email: payload.email };
}
