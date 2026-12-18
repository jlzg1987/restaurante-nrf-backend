import 'dotenv/config';
import { z } from 'zod';

export const env = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4100),
    HOST: z.string().default('127.0.0.1'),
    DB_HOST: z.string().default('127.0.0.1'),
    DB_PORT: z.coerce.number().default(3306),
    DB_USER: z.string().min(1),
    DB_PASSWORD: z.string(),
    DB_NAME: z.string().regex(/^restaurante_nrf(?:_dev)?$/),
    DB_POOL_LIMIT: z.coerce.number().int().min(1).max(20).default(5),
    JWT_SECRET: z.string().min(32),
    CORS_ORIGIN: z.string().transform(value => [...new Set(value.split(/[;,]/).map(origin => origin.trim()))]).pipe(
        z.array(z.string().url().refine(value => {
            try {
                const url = new URL(value);
                return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
            } catch { return false; }
        }, 'Debe ser un origen HTTP(S) sin ruta ni barra final')).min(1)
    ),
    DANTE_SUPPORT_ENABLED: z.enum(['true','false']).default('false').transform(v=>v==='true'),
    DANTE_CORE_BASE_URL: z.string().optional(),
    DANTE_NRF_SERVICE_KEY: z.string().optional(),
    RESTAURANTE_NRF_SERVICE_KEY: z.string().optional(),
    RESEND_API_KEY: z.string().min(1).optional(),
    MAIL_FROM: z.string().trim().min(1).optional(),
    PUSH_ENABLED: z.enum(['true','false']).default('false').transform(v=>v==='true'),
    PUSH_VAPID_SUBJECT: z.string().optional(),
    PUSH_VAPID_PUBLIC_KEY: z.string().optional(),
    PUSH_VAPID_PRIVATE_KEY: z.string().optional(),
}).parse(process.env);

if (env.NODE_ENV !== 'production' && !['restaurante_nrf_dev', 'restaurante_nrf'].includes(env.DB_NAME)) {
    throw new Error('Base de datos no autorizada para desarrollo');
}

if (env.PUSH_ENABLED && (!env.PUSH_VAPID_SUBJECT || !env.PUSH_VAPID_PUBLIC_KEY || !env.PUSH_VAPID_PRIVATE_KEY)) {
    throw new Error('Web Push habilitado sin configuración VAPID completa');
}
