// ตัวช่วยที่ API ปริศนาประจำวันและโหมดอิสระใช้ร่วมกัน
export const bangkokDay = (ms = Date.now()) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
export const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export async function sha256hex(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
export function cleanName(n) {
  n = String(n || '').normalize('NFC').replace(/[\u0000-\u001f<>"'`\\]/g, '').replace(/\s+/g, ' ').trim();
  return [...n].slice(0, 24).join('');
}
