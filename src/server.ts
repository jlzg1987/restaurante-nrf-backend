import { createServer } from 'node:http';
import { app } from './app';
import { env } from './config/env';
import { pool } from './database/pool';
import { sockets } from './sockets';
import {startMarketplaceWorker} from './modules/administracion/marketplace-worker';
let stopMarketplace:()=>void=()=>{};
const server = createServer(app);
const io = sockets(server);
async function start() {
    await pool.query('SELECT 1');
    stopMarketplace=startMarketplaceWorker();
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
    io.close(() => {
        void pool.end().finally(() => process.exit(0));
    });
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
