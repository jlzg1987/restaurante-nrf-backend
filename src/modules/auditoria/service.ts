import {mark} from '../../sockets/events';
import { PoolConnection } from 'mysql2/promise';
import { Context } from '../../middlewares/auth';
export async function audit(c:PoolConnection,ctx:Pick<Context,'empresaId'|'sucursalId'> & {miembroId:string|null},accion:string,entidad:string,id:string|null,anterior:unknown,nuevo:unknown){await c.execute('INSERT INTO auditoria (empresa_id,sucursal_id,miembro_id,accion,entidad,entidad_id,anterior,nuevo) VALUES (?,?,?,?,?,?,?,?)',[ctx.empresaId,ctx.sucursalId,ctx.miembroId,accion,entidad,id,anterior==null?null:JSON.stringify(anterior),nuevo==null?null:JSON.stringify(nuevo)]);mark(c,ctx);}
