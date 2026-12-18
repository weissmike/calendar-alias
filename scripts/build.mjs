import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: {
    background: resolve(root, 'src/background/index.ts'),
    content: resolve(root, 'src/content/index.ts'),
    popup: resolve(root, 'src/popup/index.ts'),
  },
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  outdir: dist,
  sourcemap: true,
});

cpSync(resolve(root, 'public'), dist, { recursive: true });

const oauthLocalPath = resolve(root, 'oauth.local.json');
if (existsSync(oauthLocalPath)) {
  const manifestPath = resolve(dist, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const oauthLocal = JSON.parse(readFileSync(oauthLocalPath, 'utf8'));
  if (oauthLocal.key) {
    manifest.key = oauthLocal.key;
  }
  if (oauthLocal.oauth2) {
    manifest.oauth2 = oauthLocal.oauth2;
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log('Merged oauth.local.json into dist/manifest.json');
}

console.log('Built extension to dist/');
