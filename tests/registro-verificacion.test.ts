import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PoolConnection } from 'mysql2/promise';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
process.env.DB_USER = 'unit_test';
process.env.DB_PASSWORD = '';
process.env.DB_NAME = 'restaurante_nrf_dev';
process.env.JWT_SECRET = 'unit-test-secret-never-use-in-production-123';
process.env.CORS_ORIGIN = 'http://localhost:3000';
process.env.PUSH_ENABLED = 'false';

const ticket = 'a8d054d3-17cf-43a2-a889-32a1fccbfa25';
const payload = {
  empresaNombre: 'Restaurante Prueba',
  empresaTipo: 'Restaurante',
  ruc: '',
  sucursalNombre: 'Matriz',
  direccion: '',
  adminNombre: 'Usuario Prueba',
  email: 'prueba@example.test',
  telefono: '',
  passwordHash: bcrypt.hashSync('solo-prueba-123', 4),
  aceptaTerminos: true,
  aceptaPrivacidad: true,
  ip: null,
  userAgent: null,
};
const correctlyEntered = '123456';
const codeHash = bcrypt.hashSync(correctlyEntered, 4);

function fixture(overrides: Record<string, unknown> = {}, failAt = '') {
  const calls: { sql: string; values: unknown[] }[] = [];
  let id = 100;
  const pending = { ticket, email: payload.email, payload_json: JSON.stringify(payload), code_hash: codeHash, intentos: 0, vencido: 0, verified_at: null, ...overrides };
  const c = {
    async execute(sql: string, values: unknown[] = []) {
      calls.push({ sql, values });
      if (failAt && sql.includes(failAt)) throw new Error('fixture_failure');
      if (sql.startsWith('SELECT ticket')) return [[pending]];
      if (sql.startsWith('SELECT 1')) return [[]];
      if (sql.startsWith('INSERT INTO roles_permisos')) return [{ affectedRows: values.length - 2 }];
      return [{ affectedRows: 1 }];
    },
    async query(sql: string) {
      calls.push({ sql, values: [] });
      return [[{ id: String(++id) }]];
    },
  } as unknown as PoolConnection;
  return { c, calls };
}

test('payload JSON como objeto, texto, Buffer o doble serialización', async () => {
  const { readRegistrationPayload } = await import('../src/modules/auth/registro-verificacion');
  for (const value of [payload, JSON.stringify(payload), Buffer.from(JSON.stringify(payload)), JSON.stringify(JSON.stringify(payload))]) {
    assert.deepEqual(readRegistrationPayload(value, payload.email), payload);
  }
});

test('rechaza payload inválido, identidad distinta o consentimientos ausentes', async () => {
  const { readRegistrationPayload } = await import('../src/modules/auth/registro-verificacion');
  for (const value of ['bad json', [], {}, { ...payload, email: 'otro@example.test' }, { ...payload, aceptaPrivacidad: false }, { ...payload, passwordHash: 'invalid' }]) {
    assert.throws(() => readRegistrationPayload(value, payload.email), { status: 422 });
  }
});

test('OTP incorrecto incrementa solo intentos; no crea empresa', async () => {
  const { verifyRegistration } = await import('../src/modules/auth/registro-verificacion');
  const { c, calls } = fixture();
  assert.deepEqual(await verifyRegistration(c, { ticket, code: '654321' }), { ok: false });
  assert.match(calls[0]!.sql, /CAST\(payload_json AS CHAR CHARACTER SET utf8mb4\).*UTC_TIMESTAMP\(6\).*FOR UPDATE/);
  assert.equal(calls.length, 2);
  assert.match(calls[1]!.sql, /SET intentos=intentos\+1/);
});

test('OTP vencido, agotado o usado no permite escritura', async () => {
  const { verifyRegistration } = await import('../src/modules/auth/registro-verificacion');
  for (const [fields, status] of [[{ vencido: 1 }, 410], [{ intentos: 5 }, 429], [{ verified_at: '2026-12-29 12:00:00' }, 404]] as const) {
    const { c, calls } = fixture(fields);
    await assert.rejects(verifyRegistration(c, { ticket, code: correctlyEntered }), { status });
    assert.equal(calls.length, 1);
  }
});

test('registro válido crea todos los recursos y asigna permisos en dos consultas; marca verificación al final', async () => {
  const { verifyRegistration } = await import('../src/modules/auth/registro-verificacion');
  const { permissions } = await import('../src/modules/administracion/permissions');
  const { c, calls } = fixture();
  const result = await verifyRegistration(c, { ticket, code: correctlyEntered });
  assert.equal(result.ok, true);
  for (const table of ['empresas', 'sucursales', 'bodegas', 'usuarios', 'miembros', 'roles', 'miembros_roles', 'configuraciones', 'consentimientos_legales', 'auditoria']) {
    assert.ok(calls.some(call => call.sql.startsWith('INSERT INTO ' + table + '(') || call.sql.startsWith('INSERT INTO ' + table + ' (')), table);
  }
  assert.equal(calls.filter(call => /^INSERT INTO (permisos|roles_permisos)\(/.test(call.sql)).length, 2);
  const grant = calls.find(call => call.sql.startsWith('INSERT INTO roles_permisos'));
  assert.deepEqual(grant?.values.slice(2), [...new Set(permissions)]);
  assert.match(calls.at(-1)!.sql, /UPDATE registro_verificaciones SET verified_at/);
});

test('un fallo intermedio informa su etapa y no marca el ticket como verificado', async () => {
  const { verifyRegistration } = await import('../src/modules/auth/registro-verificacion');
  const { c, calls } = fixture({}, 'INSERT INTO configuraciones');
  let stage = '';
  await assert.rejects(verifyRegistration(c, { ticket, code: correctlyEntered }, name => { stage = name; }), /fixture_failure/);
  assert.equal(stage, 'configuracion');
  assert.ok(!calls.some(call => /SET verified_at/.test(call.sql)));
});

test('proxy de Express: solo confía en loopback, no en un cliente remoto', async () => {
  const { app } = await import('../src/app');
  const trust = app.get('trust proxy fn');
  assert.equal(trust('127.0.0.1', 0), true);
  assert.equal(trust('::1', 0), true);
  assert.equal(trust('203.0.113.10', 0), false);
});
