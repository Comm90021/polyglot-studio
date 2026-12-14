import { defineConfig, type Plugin } from 'vite';
import { copyFileSync, createReadStream, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Keep the public sample packs in dist. Preview mounts the optional local files
// separately, so a regular build never copies personal study material into dist.
function languagePacks(): Plugin {
  return {
    name: 'polyglot-packs',
    writeBundle({ dir }) {
      if (!dir) return;
      for (const id of ['ja', 'en']) {
        const src = join('packs', id);
        const dest = join(dir, src);
        mkdirSync(dest, { recursive: true });
        for (const file of readdirSync(src).filter(name => name.endsWith('.json'))) {
          copyFileSync(join(src, file), join(dest, file));
        }
      }
    },
    configurePreviewServer(server) {
      server.middlewares.use('/packs/ja', (req, res, next) => {
        const path = (req.url || '').split('?')[0];
        const match = /^\/(web|audio)\/(?:[\w-]+\/)*[\w-]+\.(mp3|m4a|wav|png|webp|jpg|pdf|json)$/.exec(path);
        if (!match) return next();
        const file = join('packs', 'ja', path);
        const info = statSync(file, { throwIfNoEntry: false });
        if (!info?.isFile()) return next();
        const types: Record<string, string> = {
          mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', pdf: 'application/pdf',
          png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', json: 'application/json',
        };
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
        const start = Number(range?.[1] || 0);
        const end = Math.min(Number(range?.[2] || info.size - 1), info.size - 1);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', types[match[2]]);
        if (start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end();
          return;
        }
        if (range) {
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
        }
        res.setHeader('Content-Length', end - start + 1);
        if (req.method === 'HEAD') return res.end();
        const stream = createReadStream(file, { start, end });
        res.on('close', () => stream.destroy());
        stream.on('error', () => res.destroy()).pipe(res);
      });
    },
  };
}

function devWebProxyPlugin(): Plugin {
  return {
    name: 'polyglot-dev-web-proxy',
    configureServer(server) {
      server.middlewares.use('/api/web-proxy', async (req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', 'http://localhost');
          const target = reqUrl.searchParams.get('url') || '';
          if (!(target.startsWith('https://') || target.startsWith('http://'))) {
            res.statusCode = 400;
            res.end('Invalid target url');
            return;
          }
          const upstream = await fetch(target, {
            headers: {
              'User-Agent': 'Mozilla/5.0 PolyglotStudio/0.2',
              'Api-User-Agent': 'PolyglotStudio/0.2 (https://github.com/Comm90021/polyglot-studio)',
            },
          });
          const buf = Buffer.from(await upstream.arrayBuffer());
          res.statusCode = upstream.status;
          const ct = upstream.headers.get('content-type');
          if (ct) res.setHeader('Content-Type', ct);
          res.end(buf);
        } catch (err) {
          res.statusCode = 502;
          res.end(String(err));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [languagePacks(), devWebProxyPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      allow: ['.']
    }
  },
  build: {
    target: 'es2022',
    outDir: 'dist'
  }
});
