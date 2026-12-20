// SUDOKU RENMA — API ตารางอันดับโหมดอิสระ (ใช้ D1 ตัวเดียวกับปริศนาประจำวัน: DB)
// แยกตารางตาม รูปแบบ × ขนาด × ระดับความยาก นับเวลาดีที่สุดของแต่ละคน
//   POST /api/free/start   {name, type, size, diff, box} -> {id, seed, box}
//   POST /api/free/finish  {id, grid, leaves}            -> {ok, secs, best, rank, players}
//   GET  /api/free/board?type=&size=&diff=&period=all|week -> {players, top:[{name,secs,leaves,v}]}
// เซิร์ฟเวอร์เป็นคนเลือกโจทย์จากคลัง จับเวลา และตรวจคำตอบด้วย hash
import { account } from '../../_account.js';
import { bangkokDay, json, sha256hex, cleanName } from '../../_shared.js';
import { FREE_POOL } from '../../_free-pool.js';

const HASH_LEN = 10;
const MAX_STARTS_PER_IP = 600;                // ต่อวัน (ทั้งโรงเรียนอาจใช้ IP เดียวกัน)
const MIN_SECS = { 6: 10, 8: 20, 9: 25 };     // เร็วกว่านี้ถือว่าผิดปกติ

const poolOf = key => Object.hasOwn(FREE_POOL, key) ? FREE_POOL[key] : [[], ''];   // [เลขโจทย์, hash ต่อกัน]
const boardKey = (type, size, diff) => {
  const k = `${type}-${size}-${diff}`;
  return Object.hasOwn(FREE_POOL, k + '-h') ? k : null;
};
// จันทร์ 00:00 เวลาไทยของสัปดาห์นี้
function weekStart(now) {
  const d = Date.parse(bangkokDay(now) + 'T00:00:00Z');
  return d - ((new Date(d).getUTCDay() + 6) % 7) * 864e5 - 7 * 3600e3;
}
let ready = false;
async function ensureSchema(db) {
  if (ready) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS free_runs (id TEXT PRIMARY KEY, k TEXT NOT NULL, seed TEXT NOT NULL, who TEXT NOT NULL,
      name TEXT NOT NULL, v INTEGER DEFAULT 0, day TEXT NOT NULL, ip TEXT, start_ms INTEGER NOT NULL, end_ms INTEGER, secs INTEGER,
      leaves INTEGER DEFAULT 0, ok INTEGER DEFAULT 0)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_free_board ON free_runs(k, ok, end_ms)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_free_who ON free_runs(who, k)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_free_ip ON free_runs(day, ip)`),
  ]);
  ready = true;
}

export async function onRequest({ request, env, params }) {
  const action = params.action, db = env.DB;
  if (!db) return json({ error: 'no_db', message: 'ยังไม่ได้ผูกฐานข้อมูล D1 (ชื่อ DB)' }, 503);
  try {
    await ensureSchema(db);
    const now = Date.now(), today = bangkokDay(now);

    if (action === 'board' && request.method === 'GET') {
      const q = new URL(request.url).searchParams;
      const k = boardKey(q.get('type'), q.get('size'), q.get('diff'));
      if (!k) return json({ error: 'mode' }, 400);
      const since = q.get('period') === 'week' ? weekStart(now) : 0;
      // SQLite: คอลัมน์อื่นมาจากแถวที่ MIN(secs) เลือก
      const [top, cnt] = await db.batch([
        db.prepare(`SELECT name, MIN(secs) AS secs, leaves, v, end_ms FROM free_runs
          WHERE k = ? AND ok = 1 AND end_ms >= ? GROUP BY who ORDER BY secs ASC, end_ms ASC LIMIT 100`).bind(k, since),
        db.prepare(`SELECT COUNT(DISTINCT who) AS n FROM free_runs WHERE k = ? AND ok = 1 AND end_ms >= ?`).bind(k, since),
      ]);
      return json({ players: cnt.results[0].n, top: top.results.map(({ name, secs, leaves, v }) => ({ name, secs, leaves, v })) });
    }

    if (request.method !== 'POST') return json({ error: 'method' }, 405);
    let body;
    try { body = await request.json(); } catch (e) { body = null; }
    if (!body || typeof body !== 'object') return json({ error: 'bad_json' }, 400);

    if (action === 'start') {
      const name = cleanName(body.name);
      if (!name) return json({ error: 'name', message: 'กรุณาใส่ชื่อ' }, 400);
      const k = boardKey(body.type, body.size, body.diff);
      if (!k) return json({ error: 'mode', message: 'ไม่มีรูปแบบนี้' }, 400);
      const ip = (await sha256hex((request.headers.get('cf-connecting-ip') || 'x') + '|' + today)).slice(0, 16);
      const c = await db.prepare(`SELECT COUNT(*) AS n FROM free_runs WHERE day = ? AND ip = ?`).bind(today, ip).first();
      if (c.n >= MAX_STARTS_PER_IP) return json({ error: 'limit', message: 'วันนี้เริ่มแข่งครบจำนวนครั้งที่กำหนดแล้ว' }, 429);
      const acc = await account(request, env), who = acc ? String(acc.id) : '~' + name;
      // เลือกแนวกรอบตามที่ขอ แล้วสุ่มโจทย์ที่คนนี้ยังไม่เคยเปิด (ถ้าเปิดครบแล้วเริ่มวนใหม่)
      const boxes = ['h', 'v'].filter(b => poolOf(`${k}-${b}`)[0].length && (Number(body.size) === 9 || !['h', 'v'].includes(body.box) || body.box === b));
      const all = boxes.flatMap(b => poolOf(`${k}-${b}`)[0].map(i => `${k}-${b}-${i}`));
      const used = new Set((await db.prepare(`SELECT DISTINCT seed FROM free_runs WHERE who = ? AND k = ?`).bind(who, k).all()).results.map(r => r.seed));
      const fresh = all.filter(s => !used.has(s)), pick = fresh.length ? fresh : all;
      const seed = pick[crypto.getRandomValues(new Uint32Array(1))[0] % pick.length];
      const id = crypto.randomUUID();
      await db.prepare(`INSERT INTO free_runs (id, k, seed, who, name, v, day, ip, start_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, k, seed, who, name, acc ? 1 : 0, today, ip, Date.now()).run();
      return json({ id, seed, box: seed.split('-')[3] });
    }

    if (action === 'finish') {
      const run = await db.prepare(`SELECT * FROM free_runs WHERE id = ?`).bind(String(body.id || '')).first();
      if (!run) return json({ error: 'run', message: 'ไม่พบรอบการเล่นนี้' }, 404);
      let secs = run.secs;
      if (!run.ok) {
        const grid = String(body.grid || '');
        const i = run.seed.lastIndexOf('-'), [idx, hashes] = poolOf(run.seed.slice(0, i));
        const n = idx.indexOf(Number(run.seed.slice(i + 1)));
        const want = n < 0 ? '' : hashes.slice(n * HASH_LEN, (n + 1) * HASH_LEN);
        if (!want || !/^[1-9]{36,153}$/.test(grid) || (await sha256hex(run.seed + '|' + grid)).slice(0, HASH_LEN) !== want)
          return json({ error: 'wrong', message: 'คำตอบยังไม่ถูกต้อง' }, 400);
        secs = Math.round((now - run.start_ms) / 1000);
        if (secs < MIN_SECS[run.k.split('-')[1]]) return json({ error: 'too_fast', message: 'เวลาเร็วผิดปกติ ระบบไม่บันทึกผลนี้' }, 400);
        const leaves = Math.max(0, Math.min(999, parseInt(body.leaves, 10) || 0));
        await db.prepare(`UPDATE free_runs SET ok = 1, end_ms = ?, secs = ?, leaves = ? WHERE id = ? AND ok = 0`).bind(now, secs, leaves, run.id).run();
      }
      const { best } = await db.prepare(`SELECT MIN(secs) AS best FROM free_runs WHERE who = ? AND k = ? AND ok = 1`).bind(run.who, run.k).first();
      const r = await db.prepare(`SELECT COUNT(*) AS players, COALESCE(SUM(s < ?), 0) AS better
        FROM (SELECT MIN(secs) AS s FROM free_runs WHERE k = ? AND ok = 1 GROUP BY who)`).bind(best, run.k).first();
      return json({ ok: true, secs, best, rank: r.better + 1, players: r.players });
    }
    return json({ error: 'not_found' }, 404);
  } catch (e) {
    return json({ error: 'server', message: String(e && e.message || e) }, 500);
  }
}
