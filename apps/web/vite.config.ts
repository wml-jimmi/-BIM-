import { fileURLToPath, URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const {version}=JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8')) as {version:string};
  return {
    define:{__PLATFORM_VERSION__:JSON.stringify(version)},
    root: fileURLToPath(new URL('.', import.meta.url)),
    plugins: [vue()],
    server: {
      host: '127.0.0.1',
      port: Number(env.WEB_PORT || 5173),
      strictPort: true,
      proxy: { '/api': {
        target: 'http://127.0.0.1:' + (env.API_PORT || 3100),
        configure(proxy) {
          proxy.on('proxyReq', (upstream, req) => {
            upstream.removeHeader('x-curtain-local-preview');
            const remote = req.socket.remoteAddress;
            const origin = req.headers.origin;
            const host = req.headers.host;
            const key = env.CURTAIN_LOCAL_PREVIEW_KEY ?? '';
            if (mode === 'development' && /^[0-9a-f]{64}$/.test(key)
              && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(remote ?? '')
              && /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host ?? '')
              && !req.headers.forwarded && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host']
              && (!origin || origin === 'http://' + host)
              && (!req.headers['sec-fetch-site'] || ['same-origin','none'].includes(req.headers['sec-fetch-site']))) {
              upstream.setHeader('x-curtain-local-preview', key);
            }
          });
        },
      } },
    },
  };
});
