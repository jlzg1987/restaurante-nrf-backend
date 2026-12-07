import 'dotenv/config';
import { z } from 'zod';
export const env = z.object({ NODE_ENV: z.enum(['development', 'test', 'production']).default('development'), PORT: z.coerce.number().int().min(1).max(65535).default(4100), HOST: z.string().default('127.0.0.1'), DB_HOST: z.string().default('127.0.0.1'), DB_PORT: z.coerce.number().default(3306), DB_USER: z.string().min(1), DB_PASSWORD: z.string(), DB_NAME: z.string().regex(/^restaurante_nrf(?:_dev)?$/), DB_POOL_LIMIT: z.coerce.number().int().min(1).max(20).default(5), JWT_SECRET: z.string().min(32), CORS_ORIGIN: z.string().url() }).parse(process.env);
if (
    env.NODE_ENV !== 'production' &&
    !['restaurante_nrf_dev', 'restaurante_nrf'].includes(env.DB_NAME)
) {
    throw new Error('Base de datos no autorizada para desarrollo');
}