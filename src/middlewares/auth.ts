import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env';
import { rows } from '../database/pool';
import { HttpError } from '../shared/errors';
export const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
const claims = z.object({ sub: id });
export function token(userId: string) { return jwt.sign({}, env.JWT_SECRET, { subject: userId, algorithm: 'HS256', issuer: 'restaurante-nrf', audience: 'restaurante-nrf-api', expiresIn: '18h' }); }
export function verify(t: string) { try { return claims.parse(jwt.verify(t, env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'restaurante-nrf', audience: 'restaurante-nrf-api' })).sub; } catch { throw new HttpError(401, 'Sesión inválida o expirada'); } }
export type Context = { usuarioId: string; empresaId: string; sucursalId: string; miembroId: string; permisos: Set<string> };
declare global { namespace Express { interface Request { usuarioId?: string; ctx?: Context } } }
export async function authenticate(req: Request, _res: Response, next: NextFunction) { const h = req.headers.authorization; if (!h?.startsWith('Bearer ')) throw new HttpError(401, 'Autenticación requerida'); req.usuarioId = verify(h.slice(7)); const u = await rows('SELECT id FROM usuarios WHERE id=? AND activo=1', [req.usuarioId]); if (!u.length) throw new HttpError(401, 'Usuario inactivo'); next(); }
export async function context(usuarioId: string, empresaId: string, sucursalId: string): Promise<Context> { const r = await rows(`SELECT CAST(m.id AS CHAR) miembro_id,p.codigo FROM miembros m JOIN usuarios u ON u.id=m.usuario_id AND u.activo=1 JOIN empresas e ON e.id=m.empresa_id AND e.activo=1 JOIN miembros_roles mr ON mr.empresa_id=m.empresa_id AND mr.miembro_id=m.id JOIN sucursales s ON s.empresa_id=mr.empresa_id AND s.id=mr.sucursal_id AND s.activo=1 LEFT JOIN roles_permisos rp ON rp.empresa_id=mr.empresa_id AND rp.rol_id=mr.rol_id LEFT JOIN permisos p ON p.id=rp.permiso_id WHERE m.usuario_id=? AND m.empresa_id=? AND mr.sucursal_id=? AND m.activo=1`, [usuarioId, empresaId, sucursalId]); if (!r.length) throw new HttpError(403, 'Sin acceso a esta sucursal'); return { usuarioId, empresaId, sucursalId, miembroId: String(r[0]!.miembro_id), permisos: new Set(r.flatMap(x => x.codigo ? [String(x.codigo)] : [])) }; }
export async function tenant(req: Request, _res: Response, next: NextFunction) { req.ctx = await context(req.usuarioId!, id.parse(req.header('x-empresa-id')), id.parse(req.header('x-sucursal-id'))); next(); }
export function requirePermission(p: string) { return (req: Request, _res: Response, next: NextFunction) => { if (!req.ctx?.permisos.has(p)) throw new HttpError(403, 'Permiso insuficiente'); next(); }; }
