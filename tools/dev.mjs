// เปิดเว็บพร้อมตารางอันดับในเครื่อง: node tools/dev.mjs  ->  http://localhost:8769  (ข้อมูลหายเมื่อปิด)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeD1, callApi } from './local-api.mjs';
const ROOT = fileURLToPath(new URL('..', import.meta.url)), env = { DB: fakeD1() };
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg' };
http.createServer(async (q, s) => {
  const chunks = []; for await (const c of q) chunks.push(c);
  const r = await callApi('http://localhost' + q.url, { method: q.method, body: chunks.length ? Buffer.concat(chunks) : undefined }, env);
  if (r) { s.writeHead(r.status, Object.fromEntries(r.headers)); s.end(await r.text()); return; }
  let u = decodeURIComponent(q.url.split('?')[0]); if (u.endsWith('/')) u += 'index.html';
  const f = path.join(ROOT, u);
  if (!f.startsWith(ROOT)) { s.writeHead(403); s.end(); return; }
  fs.readFile(f, (e, d) => { s.writeHead(e ? 404 : 200, { 'content-type': TYPE[path.extname(f)] || 'application/octet-stream' }); s.end(d); });
}).listen(8769, '127.0.0.1');
