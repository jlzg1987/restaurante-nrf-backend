// Dominio oficial administrado por NETCOMP RF. Mantener alineado con frontend/app/public-links.ts.
export const PUBLIC_ORIGIN = 'https://rest.netcomprf.com';
export const publicTrackingUrl = (token: string) => `${PUBLIC_ORIGIN}/restaurantes/seguimiento#${token}`;
