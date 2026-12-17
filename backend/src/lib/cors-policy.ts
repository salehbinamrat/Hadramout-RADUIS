// Trusted single-origin CORS policy adapted from Hadramout-Radius2 (c44dfbaa).
// Next.js static response headers cannot select among multiple request origins.
function parseHttpOrigin(raw: string, originOnly: boolean): string | null {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (originOnly && (url.pathname !== '/' || url.search || url.hash)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function resolveAllowedOrigin(env: NodeJS.ProcessEnv = process.env): string {
  for (const raw of (env.ALLOWED_ORIGINS || env.CORS_ALLOWED_ORIGIN || '').split(',')) {
    const origin = parseHttpOrigin(raw.trim(), true);
    if (origin) return origin;
  }
  return parseHttpOrigin((env.NEXTAUTH_URL || '').trim(), false) || 'http://localhost:3000';
}

export function buildApiCorsHeaders(env: NodeJS.ProcessEnv = process.env) {
  return [
    { key: 'Access-Control-Allow-Origin', value: resolveAllowedOrigin(env) },
    { key: 'Vary', value: 'Origin' },
    { key: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,DELETE,PATCH,OPTIONS' },
    { key: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization, x-cron-secret, x-requested-with' },
    { key: 'Access-Control-Allow-Credentials', value: 'true' },
    { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate' },
  ];
}
