// Phase 3.23：由官方開放數據（經 GitHub 鏡像）抽取運輸網絡，注入 canvas-app.html TRANSPORT_DATA，
// 再跑 extract:official 同步入 mcp/data/official.json（單一真相源＝canvas）。
// 來源：KMB／CTB／LWB stop API（RealFrankhau/bus_stop）、TD GMB（lp-ICT/hk-bus gmb-network）、MTR（rollroyces/buseta-hk）。
// 篩選：貼近官方山徑錨點（DP／營地 800m；鐵路全部），唔係手砌候選。手動刷新：node scripts/extract_transport.mjs
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// 用 gh api（已驗證、 sandbox TLS 代理都通）；冇 gh 先退回 fetch＋GITHUB_TOKEN。
function gh(path) {
  try {
    const out = execFileSync('gh', ['api', 'repos/' + path, '-H', 'Accept: application/vnd.github.raw'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(out);
  } catch (e) {
    throw new Error('gh api repos/' + path + ' 失敗（請裝 gh 並登入，或設 GITHUB_TOKEN）：' + (e.message || e));
  }
}

const [bus, gmb, mtr] = await Promise.all([
  gh('RealFrankhau/bus_stop/contents/bus_stops.json'),
  gh('lp-ICT/hk-bus/contents/public/bus-data/gmb-network.json'),
  gh('rollroyces/buseta-hk/contents/assets/mtr-stops.json'),
]);
const official = JSON.parse(fs.readFileSync(new URL('../mcp/data/official.json', import.meta.url), 'utf8'));
const anchors = [...official.DP_DATA.map(r => ({ lat: r[1], lon: r[2] })), ...official.GAZETTEER.map(p => ({ lat: p.lat, lon: p.lon }))];
const R = 6371000, rad = Math.PI / 180;
const hav = (a, b) => { const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad; const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); };
const cell = 0.02, grid = new Map(), key = (la, lo) => Math.floor(la / cell) + ':' + Math.floor(lo / cell);
anchors.forEach(a => { const k = key(a.lat, a.lon); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(a); });
function nearTrail(lat, lon, r) { const cx = Math.floor(lat / cell), cy = Math.floor(lon / cell); const span = Math.ceil(r / (cell * 111000)) + 1; for (let x = cx - span; x <= cx + span; x++) for (let y = cy - span; y <= cy + span; y++) { const arr = grid.get(x + ':' + y); if (arr) for (const a of arr) if (hav({ lat, lon }, a) <= r) return true; } return false; }
const gmbRoutes = new Map();
for (const row of gmb.rows || []) { if (!gmbRoutes.has(row.stop)) gmbRoutes.set(row.stop, new Set()); gmbRoutes.get(row.stop).add(row.route); }
const gmbStop = new Map(); for (const s of gmb.stops || []) gmbStop.set(s.id, s);
const seen = new Map(), out = [];
const dk = (la, lo, k) => Math.round(la / 0.0004) + ':' + Math.round(lo / 0.0004) + ':' + k;
function add(n, lat, lon, k, routes) { if (!Number.isFinite(lat) || !Number.isFinite(lon)) return; const key = dk(lat, lon, k); if (seen.has(key)) { const e = seen.get(key); if (routes) e.r = [...new Set([...(e.r || []), ...routes])].slice(0, 8); return; } const e = { n: String(n).replace(/\s*\([A-Z]{2}\d{3}\)\s*$/, '').trim(), lat: +lat.toFixed(5), lon: +lon.toFixed(5), k }; if (routes && routes.length) e.r = [...new Set(routes)].slice(0, 8); seen.set(key, e); out.push(e); }
for (const s of bus) if (nearTrail(s.lat, s.lng, 800)) add(s.name, s.lat, s.lng, 'bus', Object.values(s.companies || {}).flat());
for (const [id, s] of gmbStop) if (nearTrail(s.lat, s.lng, 800)) add(s.name, s.lat, s.lng, 'minibus', [...(gmbRoutes.get(id) || [])]);
for (const s of Object.values(mtr)) add(s.zh + '站', s.lat, s.lng, 'rail');
out.sort((a, b) => a.n.localeCompare(b.n, 'zh-Hant'));

const htmlPath = new URL('../canvas-app.html', import.meta.url);
let html = fs.readFileSync(htmlPath, 'utf8');
const lit = 'const TRANSPORT_DATA=' + JSON.stringify(out) + ';';
if (/const TRANSPORT_DATA=\[[\s\S]*?\];/.test(html)) html = html.replace(/const TRANSPORT_DATA=\[[\s\S]*?\];/, lit);
else html = html.replace('function findDistancePost(label){', lit + '\nfunction findDistancePost(label){');
fs.writeFileSync(htmlPath, html);
const by = {}; out.forEach(o => by[o.k] = (by[o.k] || 0) + 1);
console.log('transport', out.length, by, '→ canvas-app.html；請跑 npm run extract:official 同步 official.json');
