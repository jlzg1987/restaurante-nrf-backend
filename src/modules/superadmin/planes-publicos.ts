import { Router } from 'express';
import { rows } from '../../database/pool';
import { catalogo } from './planes';

// Catálogo comercial de solo lectura. No depende de una empresa ni requiere sesión.
export async function listarPlanesPublicos(consultar: typeof rows = rows) {
 const planes = await consultar(`SELECT CAST(p.id AS CHAR) id,p.nombre,p.descripcion,p.moneda,
  p.precio_mensual,p.precio_anual,p.max_sucursales,p.max_usuarios,p.max_mesas,
  (SELECT GROUP_CONCAT(m.modulo ORDER BY m.modulo SEPARATOR ',')
   FROM saas_plan_modulos m WHERE m.plan_id=p.id) modulos_csv
  FROM saas_planes p
  WHERE p.activo=1 AND p.visible=1 AND p.moneda='USD'
   AND (p.precio_mensual IS NOT NULL OR p.precio_anual IS NOT NULL)
  ORDER BY p.precio_mensual IS NULL,p.precio_mensual,p.precio_anual,p.nombre,p.id`);
 return planes.map(p => {
  const incluidos = new Set(String(p.modulos_csv ?? '').split(','));
  // Lista explícita de campos públicos; nunca se devuelven revisiones, datos de
  // empresas, contratos, pagos, claves ni configuraciones administrativas.
  return {
   id: String(p.id),
   nombre: String(p.nombre),
   descripcion: String(p.descripcion ?? ''),
   moneda: 'USD' as const,
   precio_mensual: p.precio_mensual == null ? null : String(p.precio_mensual),
   precio_anual: p.precio_anual == null ? null : String(p.precio_anual),
   max_sucursales: p.max_sucursales == null ? null : Number(p.max_sucursales),
   max_usuarios: p.max_usuarios == null ? null : Number(p.max_usuarios),
   max_mesas: p.max_mesas == null ? null : Number(p.max_mesas),
   modulos: catalogo.filter(m => incluidos.has(m.codigo)),
  };
 });
}

export function crearPlanesPublicos(consultar: typeof rows = rows) {
 const router = Router();
 router.get('/', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ok: true, data: await listarPlanesPublicos(consultar)});
 });
 return router;
}

export const planesPublicos = crearPlanesPublicos();
