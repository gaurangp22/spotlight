// Render sets RENDER_EXTERNAL_HOSTNAME. Keep other installations independent.
export function webSettings(env = process.env) {
  const alpha = env.RENDER_EXTERNAL_HOSTNAME === 'spotlight-68sx.onrender.com';
  const configured = env.WEB_APP_URL?.trim().replace(/\/+$/, '');
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i;
  const webApp = alpha && (!configured || local.test(configured))
    ? 'https://riffs-mu.vercel.app/app'
    : configured || 'http://localhost:8081';
  const origin = new URL(webApp).origin;
  const origins = (env.ALLOWED_ORIGINS || (configured || alpha ? origin : 'http://localhost:8081,http://127.0.0.1:8081'))
    .split(',').map(value => value.trim()).filter(Boolean);
  if (alpha && !origins.includes(origin)) origins.push(origin);
  return { webApp, origins: alpha ? origins.filter(value => !local.test(value)) : origins };
}
