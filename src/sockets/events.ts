import { EventEmitter } from 'node:events';
import type { PoolConnection } from 'mysql2/promise';
type Scope={empresaId:string;sucursalId:string};
const pending=new WeakMap<PoolConnection,Map<string,Scope>>();
export const changes=new EventEmitter();
export function room(x:Scope){return `tenant:${x.empresaId}:${x.sucursalId}`;}
export function mark(c:PoolConnection,x:Scope){let scopes=pending.get(c);if(!scopes){scopes=new Map();pending.set(c,scopes);}scopes.set(room(x),{empresaId:x.empresaId,sucursalId:x.sucursalId});}
export function discard(c:PoolConnection){pending.delete(c);}
export function committed(c:PoolConnection){const scopes=pending.get(c);discard(c);for(const x of scopes?.values()||[]){try{changes.emit('committed',x);}catch(e){console.error('Realtime notification failed',e instanceof Error?e.message:'unknown');}}}
