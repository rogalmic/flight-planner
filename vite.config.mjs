import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tilesRoot = path.resolve(__dirname, 'tiles');

export default defineConfig({
  root: 'src',
  base: './',
  publicDir: path.resolve(__dirname, 'public'),
  server: {
    open: '/flight.html',
    fs: {
      allow: ['..']
    }
  },
  plugins: [
    {
      name: 'serve-local-tiles',
      configureServer(server) {
        server.middlewares.use('/tiles', (req, res, next) => {
          const relPath = (req.url || '').split('?')[0].replace(/^\/+/, '');
          const filePath = path.join(tilesRoot, relPath);
          if (!filePath.startsWith(tilesRoot)) return next();
          if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            res.setHeader('Content-Type', 'image/png');
            fs.createReadStream(filePath).pipe(res);
            return;
          }
          next();
        });
      }
    }
  ]
});
