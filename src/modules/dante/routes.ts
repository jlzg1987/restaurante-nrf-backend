import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../../config/env';
import { pool } from '../../database/pool';
import { authorized, validKey, PROTOCOL_VERSION } from './transport';

export const danteConnector = Router();
danteConnector.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
danteConnector.use(rateLimit({windowMs:60_000,limit:60,standardHeaders:true,legacyHeaders:false}));
danteConnector.get('/health',async(req,res)=>{
  if (!validKey(env.RESTAURANTE_NRF_SERVICE_KEY) || env.RESTAURANTE_NRF_SERVICE_KEY === env.DANTE_NRF_SERVICE_KEY) {
    res.status(503).json({ok:false,code:'CONNECTOR_DISABLED'});return;
  }
  if (!authorized(env.RESTAURANTE_NRF_SERVICE_KEY,req.get('X-Dante-Service-Key'))) {
    res.status(401).json({ok:false,code:'UNAUTHORIZED'});return;
  }
  try {
    await pool.query({sql:'SELECT 1',timeout:2000});
    res.json({ok:true,service:'restaurante-nrf',integration:'RESTAURANTE_NRF',protocol:PROTOCOL_VERSION,database:'online'});
  } catch {
    res.status(503).json({ok:false,code:'DATABASE_UNAVAILABLE'});
  }
});

import { consultarAdministracion, esConsulta } from './admin-read';
danteConnector.get('/admin/:tipo',async(req,res)=>{
  if (!validKey(env.RESTAURANTE_NRF_SERVICE_KEY) || env.RESTAURANTE_NRF_SERVICE_KEY === env.DANTE_NRF_SERVICE_KEY) {res.status(503).json({ok:false,code:'CONNECTOR_DISABLED'});return;}
  if (!authorized(env.RESTAURANTE_NRF_SERVICE_KEY,req.get('X-Dante-Service-Key'))) {res.status(401).json({ok:false,code:'UNAUTHORIZED'});return;}
  const tipo=req.params.tipo;
  if (!esConsulta(tipo)) {res.status(404).json({ok:false,code:'UNKNOWN_QUERY'});return;}
  try { const data=await consultarAdministracion(tipo); res.json({ok:true,integration:'RESTAURANTE_NRF',protocol:PROTOCOL_VERSION,tipo,data,actualizado:new Date().toISOString()}); }
  catch {res.status(503).json({ok:false,code:'QUERY_UNAVAILABLE'});}
});
