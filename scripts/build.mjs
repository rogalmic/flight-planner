import { execSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src');
const publicDir = path.join(repoRoot, 'public');
const distDir = path.join(repoRoot, 'dist');

// Ensure Linux native Rollup binary is present on CI/Cloudflare Pages after npm ci
if (
  process.platform === 'linux' &&
  process.arch === 'x64' &&
  !fsSync.existsSync(path.join(repoRoot, 'node_modules', '@rollup', 'rollup-linux-x64-gnu'))
) {
  execSync('npm install --no-save --no-audit --no-fund @rollup/rollup-linux-x64-gnu@^4.59.0', {
    cwd: repoRoot,
    stdio: 'inherit'
  });
}

const { build } = await import('vite');
const { viteSingleFile } = await import('vite-plugin-singlefile');

async function buildSingleHtml(entryHtmlName, emptyOutDir) {
  await build({
    configFile: false,
    root: srcDir,
    base: './',
    publicDir,
    plugins: [
      viteSingleFile({
        removeViteModuleLoader: true
      })
    ],
    build: {
      outDir: distDir,
      emptyOutDir,
      target: 'es2022',
      cssCodeSplit: false,
      assetsInlineLimit: 100_000_000,
      rollupOptions: {
        input: path.join(srcDir, entryHtmlName)
      }
    }
  });

  const builtFile = path.join(distDir, entryHtmlName);
  const rootDest = path.join(repoRoot, entryHtmlName);
  await fs.copyFile(builtFile, rootDest);
  const stat = await fs.stat(rootDest);
  console.log(`✔ Standalone ${entryHtmlName} -> ${(stat.size / 1024).toFixed(1)} KB`);

  if (entryHtmlName === 'flight.html') {
    await fs.copyFile(builtFile, path.join(distDir, 'index.html'));
    await fs.copyFile(builtFile, path.join(repoRoot, 'index.html'));
    console.log(`✔ Standalone index.html -> ${(stat.size / 1024).toFixed(1)} KB`);
  }
}

await fs.mkdir(distDir, { recursive: true });
await buildSingleHtml('flight.html', true);
await buildSingleHtml('links.html', false);

// Copy Service Worker & PWA static assets to dist/ and repo root
const swSrc = path.join(srcDir, 'sw.js');
await fs.copyFile(swSrc, path.join(distDir, 'sw.js'));
await fs.copyFile(swSrc, path.join(repoRoot, 'sw.js'));
const swStat = await fs.stat(path.join(repoRoot, 'sw.js'));
console.log(`✔ Service worker sw.js -> ${(swStat.size / 1024).toFixed(1)} KB`);

await fs.copyFile(
  path.join(publicDir, 'manifest.webmanifest'),
  path.join(repoRoot, 'manifest.webmanifest')
);

const rootIconsDir = path.join(repoRoot, 'icons');
await fs.mkdir(rootIconsDir, { recursive: true });
const iconFiles = await fs.readdir(path.join(publicDir, 'icons'));
for (const iconName of iconFiles) {
  await fs.copyFile(
    path.join(publicDir, 'icons', iconName),
    path.join(rootIconsDir, iconName)
  );
}
console.log(`✔ PWA manifest.webmanifest + ${iconFiles.length} icons synced to root & dist/`);
