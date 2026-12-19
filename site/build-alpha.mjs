// Build both clients in the existing Vercel project rooted at site/.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(site, '..');
const origin = 'https://riffs-mu.vercel.app';
const web = origin + '/app';
const api = 'https://spotlight-68sx.onrender.com';
const run = (args, cwd, env) => execFileSync(process.execPath, args, {
  cwd, env: { ...process.env, ...env }, stdio: 'inherit',
});
if (!existsSync(join(root, 'scripts/build-web.mjs'))) {
  throw new Error('Enable files outside the site root in Vercel project settings.');
}
if (process.env.VERCEL === '1') {
  execFileSync('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' });
}
run(['node_modules/next/dist/bin/next', 'build'], site, {
  NEXT_PUBLIC_WEB_APP_URL: web, NEXT_PUBLIC_SITE_URL: origin,
});
const output = join(site, 'out', 'app');
run(['scripts/build-web.mjs', output], root, {
  RIFFS_WEB_SUBPATH: '/app', EXPO_PUBLIC_API_URL: api, EXPO_PUBLIC_WEB_URL: web,
  EXPO_NO_DOTENV: '1', CI: '1',
});
if (!readFileSync(join(output, 'index.html'), 'utf8').includes('/app/_expo/')) {
  throw new Error('App bundle is missing the /app base path.');
}
