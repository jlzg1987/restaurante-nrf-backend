import {startSaasPaymentWorker} from "./modules/superadmin/payphone-saas";
import {startPushWorker} from './modules/push/worker';
import { createServer } from 'node:http';
import { app } from './app';
import { env } from './config/env';
import { pool } from './database/pool';
import { sockets } from './sockets';
import {startMarketplaceWorker} from './modules/administracion/marketplace-worker';
import {startDanteSupportWorker} from './modules/dante/support-worker';
let stopPush:()=>Promise<void>=async()=>{};
let stopDante:()=>void=()=>{};
let stopSaas:()=>void=()=>{};
let stopMarketplace:()=>void=()=>{};
const server = createServer(app);
const io = sockets(server);
async function start() {
    await pool.query('SELECT 1');
    stopPush=await startPushWorker();
    stopMarketplace=startMarketplaceWorker();
    stopDante=startDanteSupportWorker();
    stopSaas=startSaasPaymentWorker();
    server.listen(env.PORT, env.HOST, () => console.log(`Restaurante NRF C01: http://${env.HOST}:${env.PORT}`));
}
start().catch((e) => {
    console.error('No se pudo iniciar:', e?.code || e?.message); process.exit(1);
});
let closing = false;
function stop() {
    if (closing) return;
    closing = true;
    stopMarketplace();
    stopDante();
    stopSaas();
    io.close(() => {
        void stopPush().then(()=>pool.end()).finally(() => process.exit(0));
    });
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
