import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src');
const distDir = path.join(repoRoot, 'dist');

async function buildSingleHtml(entryHtmlName, emptyOutDir) {
  await build({
    configFile: false,
    root: srcDir,
    base: './',
    publicDir: false,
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
    const indexDest = path.join(repoRoot, 'index.html');
    await fs.copyFile(builtFile, indexDest);
    console.log(`✔ Standalone index.html -> ${(stat.size / 1024).toFixed(1)} KB`);
  }
}

await fs.mkdir(distDir, { recursive: true });
await buildSingleHtml('flight.html', true);
await buildSingleHtml('links.html', false);
