import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Separate from development. Never rotate existing deployment secrets or touch a live database.
const root = fileURLToPath(new URL('./data/release/', import.meta.url));
const file = join(root, 'production.env');
mkdirSync(root, { recursive: true, mode: 0o700 });
if (existsSync(file)) {
  console.log('Keeping the existing private release configuration.');
} else {
  writeFileSync(file, [
    'NODE_ENV=production', 'PORT=8787', 'HOST=127.0.0.1',
    'TOKEN_ENCRYPTION_KEY=' + randomBytes(32).toString('hex'),
    'ADMIN_TOKEN=' + randomBytes(36).toString('base64url'),
    'DATABASE_PATH=./data/release/riffs.db',
    'RIFFS_BOTS=0', 'MARGIN_DEMO_BOTS=0',
    'PUBLIC_API_URL=', 'WEB_APP_URL=', 'ALLOWED_ORIGINS=', 'TRUSTED_PROXY_IPS=127.0.0.1,::1',
    'PUSH_ENABLED=0', 'RESEND_API_KEY=', 'EMAIL_FROM=', '',
  ].join('\n'), { flag: 'wx', mode: 0o600 });
  console.log('Created a private configuration in server/data/release/production.env. Back it up securely.');
}
