import { verificarDanteCore } from '../src/modules/dante/client';

async function main() {
  try {
    const result = await verificarDanteCore();
    console.log('NRF → Dante Core: conexión autenticada y base disponible.', result);
  } catch {
    console.error('NRF → Dante Core: no verificado. Revisar configuración, red, catálogo, Guardian y salud del servicio.');
    process.exitCode = 1;
  }
}
void main();
