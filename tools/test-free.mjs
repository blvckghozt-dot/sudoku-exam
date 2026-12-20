// ทดสอบตารางอันดับโหมดอิสระ: node tools/test-free.mjs
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { fakeD1, callApi } from './local-api.mjs';
import { FREE_POOL } from '../functions/_free-pool.js';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const a = html.indexOf('/* ================== ข้อมูลประเภทซูโดกุ'), b = html.indexOf('/* ================== วาดหน้า');
const E = new Function(html.slice(a, b) + '\nreturn {generatePuzzle,hashStr,TYPES};')();
const solve = (type, size, diff, seed, box) => Array.from(E.generatePuzzle(type, size, diff, E.hashStr('play|' + seed), box).sol).join('');

const acct = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ id: q.headers.cookie.slice(-1) === 'a' ? 7 : 8 })); });
await new Promise(r => acct.listen(0, '127.0.0.1', r));
const DB = fakeD1(), env = { DB, ACCOUNT_URL: 'http://127.0.0.1:' + acct.address().port };
const post = async (p, body, headers = {}) => { const r = await callApi('http://x/api/' + p, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers }, env); return { status: r.status, ...await r.json() }; };
const board = async (q) => { const r = await callApi('http://x/api/free/board?' + new URLSearchParams(q), {}, env); return { status: r.status, ...await r.json() }; };
const ago = (id, secs) => DB.raw.prepare('UPDATE free_runs SET start_ms = ? WHERE id = ?').run(Date.now() - secs * 1000, id);
let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok', name); };
const M = { type: 'classic', size: 6, diff: 'easy' };
async function play(name, secs, mode = M, headers = {}, leaves = 0) {
  const s = await post('free/start', { name, ...mode }, headers); assert.equal(s.status, 200, s.message);
  ago(s.id, secs);
  return { ...await post('free/finish', { id: s.id, leaves, grid: solve(mode.type, mode.size, mode.diff, s.seed, s.box) }), id: s.id, seed: s.seed };
}

await t('ทุกรูปแบบ × ขนาด × ระดับ: เล่นจบแล้วขึ้นตารางของตัวเองเท่านั้น', async () => {
  let k = 0;
  for (const [type, T] of Object.entries(E.TYPES)) for (const size of T.sizes) for (const diff of ['easy', 'medium', 'hard'])
    for (const box of size === 9 ? ['random'] : ['h', 'v']) {
      const s = await post('free/start', { name: 'ครู', type, size, diff, box });
      assert.equal(s.status, 200, type + size + diff); if (size !== 9) assert.equal(s.box, box);
      ago(s.id, 100);
      const r = await post('free/finish', { id: s.id, grid: solve(type, size, diff, s.seed, s.box) });
      assert.equal(r.ok, true, s.seed + ' ' + r.message); assert.equal(r.rank, 1); assert.equal(r.players, 1);
      const bd = await board({ type, size, diff }); assert.equal(bd.players, 1); assert.equal(bd.top[0].name, 'ครู'); k++;
    }
  assert.equal(k, Object.keys(FREE_POOL).length);
  assert.equal(DB.raw.prepare('SELECT COUNT(DISTINCT k) n FROM free_runs').get().n, 138);
  DB.raw.exec('DELETE FROM free_runs');
});
await t('อันดับใช้เวลาดีที่สุดของแต่ละคน', async () => {
  assert.equal((await play('A', 90, M, {}, 2)).rank, 1);
  assert.equal((await play('B', 50)).rank, 1);
  const r = await play('A', 70, M, {}, 5); assert.equal(r.rank, 2); assert.equal(r.players, 2);
  const w = await play('B', 200); assert.equal(w.secs, 200); assert.equal(w.best, 50); assert.equal(w.rank, 1);
  const bd = await board(M); assert.deepEqual(bd.top.map(x => [x.name, x.secs, x.leaves]), [['B', 50, 0], ['A', 70, 5]]);
});
await t('สัปดาห์นี้ไม่นับผลเก่า', async () => {
  DB.raw.prepare("UPDATE free_runs SET end_ms = end_ms - 8*864e5 WHERE who = '~B'").run();
  assert.deepEqual((await board({ ...M, period: 'week' })).top.map(x => x.name), ['A']);
  assert.equal((await board(M)).players, 2);
});
await t('คำตอบผิด เร็วผิดปกติ รอบปลอม ถูกปฏิเสธ', async () => {
  const s = await post('free/start', { name: 'C', ...M });
  assert.equal((await post('free/finish', { id: s.id, grid: '1'.repeat(36) })).error, 'wrong');
  const g = solve('classic', 6, 'easy', s.seed, s.box);
  assert.equal((await post('free/finish', { id: s.id, grid: g })).error, 'too_fast');
  assert.equal((await post('free/finish', { id: 'x', grid: g })).error, 'run');
  assert.equal((await board(M)).players, 2);
});
await t('ส่งซ้ำได้ผลเดิม', async () => {
  const r = await play('D', 60), again = await post('free/finish', { id: r.id });
  assert.equal(again.secs, 60); assert.equal(again.rank, r.rank);
});
await t('ไม่แจกโจทย์ซ้ำจนกว่าจะครบคลัง', async () => {
  const seen = new Set(); for (let i = 0; i < 100; i++) seen.add((await post('free/start', { name: 'E', ...M })).seed);
  assert.equal(seen.size, 100); assert.equal((await post('free/start', { name: 'E', ...M })).status, 200);
});
await t('บัญชี Google แยกคนแม้ชื่อซ้ำ และมีเครื่องหมาย ✓', async () => {
  const m = { ...M, diff: 'hard' }, ck = c => ({ cookie: 'mad_sid=' + '0'.repeat(63) + c });
  await play('มะลิ', 60, m, ck('a')); await play('มะลิ', 70, m, ck('b')); await play('มะลิ', 80, m);
  assert.deepEqual((await board(m)).top.map(x => [x.secs, x.v]), [[60, 1], [70, 1], [80, 0]]);
});
await t('ข้อมูลเข้าผิดรูปแบบ', async () => {
  for (const bad of [{ ...M, size: 7 }, { ...M, type: '__proto__' }, { type: 'windoku', size: 6, diff: 'easy' }, {}]) {
    assert.equal((await post('free/start', { name: 'x', ...bad })).status, 400); assert.equal((await board(bad)).status, 400);
  }
  assert.equal((await post('free/start', { ...M, name: ' <> ' })).error, 'name');
  assert.equal((await post('free/start', 'null')).status, 400);
});
await t('จำกัดจำนวนครั้งต่อ IP', async () => {
  const ip = DB.raw.prepare('SELECT ip, day FROM free_runs LIMIT 1').get(), ins = DB.raw.prepare("INSERT INTO free_runs (id,k,seed,who,name,day,ip,start_ms) VALUES (?,'z','z','z','z',?,?,0)");
  for (let i = 0; i < 600; i++) ins.run('f' + i, ip.day, ip.ip);
  assert.equal((await post('free/start', { name: 'x', ...M })).status, 429);
});
await t('ปริศนาประจำวันยังทำงานหลังแยกไฟล์ร่วม', async () => {
  const c = new Function(html.slice(a, b) + '\nreturn {dailyCfg,bangkokDay};')(), s = await post('daily/start', { name: 'ด' }); assert.equal(s.day, c.bangkokDay());
  DB.raw.prepare('UPDATE runs SET start_ms = start_ms - 99000 WHERE id = ?').run(s.id);
  const g = c.dailyCfg(s.day), P = E.generatePuzzle(g.type, g.size, g.diff, E.hashStr('renma-daily|' + s.day), 'h');
  const r = await post('daily/finish', { id: s.id, grid: Array.from(P.sol).join('') }); assert.equal(r.rank, 1, r.message);
});
acct.close(); console.log(n + ' ผ่านทั้งหมด');
