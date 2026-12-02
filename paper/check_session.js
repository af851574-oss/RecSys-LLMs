// Independent verification of hw3/argrishkina_hw3_session.json (v4 export).
// Rebuilds the native event window from the export and compares it against an unsplit
// rendering of the same native JSONL, with thinking/compaction removed the same way.
const fs = require('fs');
const path = require('path');
const os = require('os');
const ROOT = path.resolve(__dirname, '..');
const SESS = path.join(os.homedir(), '.pi/agent/sessions/--C--Users-Anna--');
const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'hw3/argrishkina_hw3_session.json'), 'utf8'));

const name = doc.derivation.statistics.native_file;
const lines = fs.readFileSync(path.join(SESS, name), 'utf8').split('\n').map(l => l.trim()).filter(Boolean);
const ev = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
let start = ev.findIndex(e => JSON.stringify(e).match(/HW3_handoff|hw3|HW3/));
if (start < 0) start = 0;

// reference: native objects, thinking parts and compaction records dropped, nothing else changed
const ref = [];
for (const e of ev.slice(start)) {
  const m = e.message;
  if (m && Array.isArray(m.content)) m.content = m.content.filter(p => p.type !== 'thinking');
  const role = m && m.role, type = e.type;
  if (['compaction', 'branch_summary'].includes(role) || ['compaction', 'branch_summary'].includes(type)) continue;
  ref.push(e);
}

const und = v => {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(und);
  if (v && typeof v === 'object') { if (Array.isArray(v.__pieces)) return v.__pieces.map(und).join(''); const o = {}; for (const k in v) o[k] = und(v[k]); return o; }
  return v;
};
const re = doc.events.map(und);

const a = JSON.stringify(ref), b = JSON.stringify(re);
let maxStr = 0;
const walk = v => { if (typeof v === 'string') maxStr = Math.max(maxStr, v.length); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
walk(doc);
const raw = fs.readFileSync(path.join(ROOT, 'hw3/argrishkina_hw3_session.json'), 'utf8');
console.log('native ref events:', ref.length, '| exported events:', doc.events.length, '| reassembled identical:', a === b);
if (a !== b) for (let i = 0; i < Math.max(ref.length, re.length); i++) if (JSON.stringify(ref[i]) !== JSON.stringify(re[i])) {
  console.log('first diff at event', i, '\n ref:', JSON.stringify(ref[i]).slice(0, 350), '\n got:', JSON.stringify(re[i]).slice(0, 350)); break;
}
console.log('file KB:', (raw.length / 1024).toFixed(0), '| longest string:', maxStr, '| HW2 comparison target ~481 KB');
console.log('generated_code files:', Object.keys(doc.generated_code).length, '| total code bytes:', Object.values(doc.generated_code).reduce((n, g) => n + g.bytes, 0));
// generated_code must match the working tree byte for byte
let ok = 0, bad = [];
for (const rel in doc.generated_code) {
  const p = path.join(ROOT, 'source', rel);
  if (!fs.existsSync(p)) { bad.push(rel + ' missing'); continue; }
  const live = fs.readFileSync(p, 'utf8');
  if (live === und(doc.generated_code[rel].content)) ok++; else bad.push(rel + ' content differs');
}
console.log('generated_code decoded matches source tree:', ok + '/' + Object.keys(doc.generated_code).length, bad.join('; '));
const szKB = Math.round(fs.statSync(path.join(ROOT, 'hw3/argrishkina_hw3_session.json')).size / 1024);
console.log('size KB:', szKB, '| platform limits: 512 MB, 20 files -> size is not a constraint');
console.log('HW2 export was 481 KB because it capped 75 strings at 1200 chars; this export caps nothing, so it is larger by design');
