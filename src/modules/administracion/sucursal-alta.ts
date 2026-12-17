import type { PoolConnection } from 'mysql2/promise';
import { insert } from '../../database/pool';

// Called only inside the transaction that provisions a new branch.
export async function crearSucursalConBodega(c: PoolConnection, empresaId: string, nombre: string, direccion: string | null) {
  const sucursalId = await insert(c, 'INSERT INTO sucursales(empresa_id,nombre,direccion) VALUES(?,?,?)', [empresaId,nombre,direccion]);
  const bodegaId = await insert(c, 'INSERT INTO bodegas(empresa_id,sucursal_id,nombre) VALUES(?,?,?)', [empresaId,sucursalId,'Bodega principal']);
  return {sucursalId,bodegaId};
}
