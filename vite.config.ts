import { defineConfig, type Plugin } from 'vite';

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
  plugins: [devWebProxyPlugin()],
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
