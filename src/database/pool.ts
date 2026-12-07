import {committed,discard} from '../sockets/events';
import mysql, { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { env } from '../config/env';
export const pool=mysql.createPool({host:env.DB_HOST,port:env.DB_PORT,user:env.DB_USER,password:env.DB_PASSWORD,database:env.DB_NAME,connectionLimit:env.DB_POOL_LIMIT,waitForConnections:true,queueLimit:50,timezone:'Z',supportBigNumbers:true,bigNumberStrings:true,dateStrings:true});
export async function transaction<T>(fn:(c:PoolConnection)=>Promise<T>):Promise<T>{const c=await pool.getConnection();try{await c.query("SET time_zone='+00:00'");await c.beginTransaction();const result=await fn(c);await c.commit();committed(c);return result;}catch(e){await c.rollback();throw e;}finally{discard(c);c.release();}}
export async function rows(sql:string,params:(string|number|null)[]=[]):Promise<RowDataPacket[]>{const c=await pool.getConnection();try{await c.query("SET time_zone='+00:00'");const [r]=await c.execute<RowDataPacket[]>(sql,params);return r;}finally{c.release();}}
export async function insert(c:PoolConnection,sql:string,params:(string|number|null)[]){await c.execute<ResultSetHeader>(sql,params);const [r]=await c.query<RowDataPacket[]>('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');return String(r[0]!.id);}
