# Restaurante NRF — C01 integrado

Entrega inicial de los dos proyectos y la base de datos exclusiva. No es todavía una versión comercial completa.

## Instalar sin perder lo que ya funciona
1. Detener el backend local y hacer una copia de su carpeta actual (incluido `.env`, solo en tu PC). Extraer el ZIP en la carpeta raíz ProyectoRestauranteNRF. Conservar `.git`, `.env` y el historial local; copiar los archivos de backend sobre el proyecto existente. No volver a importar el SQL en el VPS: ya tiene 64 tablas y 3 vistas.
2. En una terminal independiente de Windows mantener el túnel: `ssh -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -N -L 127.0.0.1:3307:127.0.0.1:3306 root@45.63.111.216`.
3. Backend: `npm install`, conservar el `.env` que ya funciona (DB_HOST=127.0.0.1, DB_PORT=3307, DB_NAME=restaurante_nrf, DB_USER=restaurante_nrf_user), `npm run build`, `npm run dev`. Comprobar http://127.0.0.1:4100/api/v1/health.
4. Si aún no existe el administrador, añadir al `.env` SEED_EMAIL, SEED_PASSWORD (12 caracteres o más, máximo 72 bytes) y SEED_EMPRESA. Ejecutar `npm run seed:admin` una vez. Si ya se creó con C01 original, NO repetir el seed: definir SEED_SLUG=restaurante-demo (o el slug real de la empresa elegida), y ejecutar `npm run upgrade:admin` para agregar los nuevos permisos al rol Administrador de esa empresa. Eliminar variables SEED_ del `.env` cuando termine.
5. Frontend: `npm install`, copiar `.env.example` a `.env.local`, `npm run dev`. Abrir http://localhost:3000 e iniciar sesión con el administrador. El origen debe coincidir con CORS_ORIGIN del backend.
6. GitHub: repositorios privados independientes, sin `.env`, node_modules, dist, .next ni contraseñas. No desplegar al VPS todavía. Para producción separar las bases y las cuentas de acceso; el entorno local usa temporalmente la base remota acordada.

## Funcionalidades entregadas
- Backend original C01 (auth, contexto multiempresa/sucursal, usuarios/roles, auditoría), con configuración Node16 y base remota permitida en desarrollo.
- Panel Next.js con inicio de sesión, selección de empresa/sucursal, JWT en memoria, resumen con conteos reales, lectura de empresa/sucursales/usuarios/roles/auditoría, creación de usuarios y roles.
- Listado y creación de categorías, platos, mesas, estaciones, menús diarios (cabecera), unidades, insumos, bodegas, proveedores y clientes. Los FK de catálogos se seleccionan desde la API. Alta de mesa crea un hash aleatorio; emisión de QR aún pendiente.
- Consultas limitadas de reservas, pedidos, cuentas, órdenes de compra, gastos y promociones. No permiten modificar estados ni ejecutar transacciones en esta versión.
- Documentación y SQL existente. No hay migraciones nuevas.

## Pendientes (no considerar implementados)
Edición de catálogos y configuración completa, asignación de platos al menú, generación y sesión QR, reservas sin solapamiento, pedidos/comandas, limpieza, caja/pagos, compras/recepción/kardex/FEFO, facturación SRI, promociones, CRM avanzado, delivery, notificaciones persistentes, gráficos financieros, superadministración y pruebas de aislamiento/concurrencia. Socket.IO conserva el handshake inicial de C01, no un sistema completo de eventos. No se ha incorporado código de los proyectos antiguos a esta versión; la integración de Cinario/POS/Motor SRI requiere trabajo de adaptación. El diseño visual es una propuesta inicial.

## Validación
Comprobación estática de columnas de los 16 catálogos/consultas contra el DDL, integridad ZIP y sintaxis TypeScript mediante transpileModule. No se ejecutó npm install ni build completo, ni pruebas de API o navegador con MySQL desde este entorno. La prueba health anterior corresponde al backend C01 original. No se modificó el servidor ni GitHub. Revisar el aislamiento de base de datos antes de producción; las escrituras de auditoría desde API están limitadas a inserciones, pero el usuario MySQL actual tiene permisos más amplios.
