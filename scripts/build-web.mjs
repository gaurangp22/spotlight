import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// A fresh Metro transform matters when switching between local and release API hosts.
const raw = process.env.EXPO_PUBLIC_API_URL;
function releaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
      !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname);
  } catch { return false; }
}
if (!releaseUrl(raw) || (process.env.EXPO_PUBLIC_WEB_URL && !releaseUrl(process.env.EXPO_PUBLIC_WEB_URL))) {
  console.error('Set EXPO_PUBLIC_API_URL to the deployed HTTPS API. If supplied, EXPO_PUBLIC_WEB_URL must also use HTTPS.');
  process.exit(1);
}
const output = process.argv[2] || 'dist';
const result = spawnSync(process.execPath, ['node_modules/expo/bin/cli', 'export', '--platform', 'web', '--clear', '--output-dir', output], { stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
const dir = join(output, '_expo', 'static', 'js', 'web');
const html = readFileSync(join(output, 'index.html'), 'utf8');
const entry = readdirSync(dir).find(file => file.startsWith('entry-') && file.endsWith('.js') && html.includes(file));
if (!entry || !readFileSync(join(dir, entry), 'utf8').includes(JSON.stringify(raw))) {
  throw new Error('The exported app does not contain the configured API address. Do not deploy this build.');
}
// Static hosts that support Netlify-style redirects must serve deep links via Expo Router.
writeFileSync(join(output, '_redirects'), '/* /index.html 200\n');
console.log('Verified web bundle for ' + new URL(raw).origin);
