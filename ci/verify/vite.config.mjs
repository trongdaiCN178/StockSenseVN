// Web for ci/verify.sh profile ui: the real app (apps/web) on 127.0.0.1:5199, /api proxied to the harness API.
// envDir is the run dir (no .env files there), so only VITE_* passed by ci/verify.sh reach the client; the cache lives in
// the run dir too, so the developer's vite cache and apps/web/dist are never touched.
import { fileURLToPath } from 'node:url';
import base from '../../apps/web/vite.config.js';

const { VERIFY_RUN_DIR, VERIFY_API_PORT, VERIFY_WEB_PORT } = process.env;
if (!VERIFY_RUN_DIR || !VERIFY_API_PORT || !VERIFY_WEB_PORT) throw new Error('chạy qua ci/verify.sh up ui');

export default {
  ...base,
  root: fileURLToPath(new URL('../../apps/web', import.meta.url)),
  envDir: VERIFY_RUN_DIR,
  cacheDir: `${VERIFY_RUN_DIR}/vite-cache`,
  server: { host: '127.0.0.1', port: Number(VERIFY_WEB_PORT), strictPort: true,
    proxy: { '/api': { target: `http://127.0.0.1:${VERIFY_API_PORT}`, changeOrigin: true } } },
};
