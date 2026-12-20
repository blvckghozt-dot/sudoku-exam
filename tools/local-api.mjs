// จำลอง Cloudflare Pages Functions + D1 ในเครื่อง (ใช้โดย dev.mjs และ test-free.mjs)
import { DatabaseSync } from 'node:sqlite';
export function fakeD1(file = ':memory:') {
  const raw = new DatabaseSync(file);
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a),
    all: async () => ({ results: raw.prepare(sql).all(...args) }),
    first: async () => raw.prepare(sql).get(...args) ?? null,
    run: async () => raw.prepare(sql).run(...args),
  });
  return { raw, prepare, batch: async l => { const o = []; for (const s of l) o.push(await s.all()); return o; } };
}
const mods = {
  daily: await import(new URL('../functions/api/daily/[action].js', import.meta.url)),
  free: await import(new URL('../functions/api/free/[action].js', import.meta.url)),
};
// คืน null ถ้าไม่ใช่เส้นทาง API
export async function callApi(url, init, env) {
  const m = new URL(url).pathname.match(/^\/api\/(daily|free)\/([a-z]+)$/);
  return m ? mods[m[1]].onRequest({ request: new Request(url, init), env, params: { action: m[2] } }) : null;
}
