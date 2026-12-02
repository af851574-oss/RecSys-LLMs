// Independent verification of hw3/argrishkina_hw3_session.json: rebuild every event from the
// exported file and compare it with an unsplit rendering of the same native log window.
// Catches loss, reordering, altered characters and bad piece joins.
const fs = require('fs');
const path = require('path');
const os = require('os');
const ROOT = path.resolve(__dirname, '..');
const SESS = path.join(os.homedir(), '.pi/agent/sessions/--C--Users-Anna--');
const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'hw3/argrishkina_hw3_session.json'), 'utf8'));

const files = fs.readdirSync(SESS).filter(f => f.endsWith('.jsonl'))
  .map(f => ({ f, m: fs.statSync(path.join(SESS, f)).mtimeMs })).sort((a, b) => b.m - a.m);
const name = doc.transformation_from_native_log.statistics.native_file;
const lines = fs.readFileSync(path.join(SESS, name), 'utf8').split('\n').map(l => l.trim()).filter(Boolean);
const ev = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
let start = ev.findIndex(e => JSON.stringify(e).match(/HW3_handoff|hw3|HW3/));
if (start < 0) start = 0;
const SKIP = new Set(['compaction', 'branch_summary', 'model_change', 'thinking_level_change', 'session', 'session_info']);

const ref = [];
for (const e of ev.slice(start)) {
  const m = e.message;
  if (!m || SKIP.has(m.role) || SKIP.has(e.type)) continue;
  const src = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }];
  ref.push({
    role: m.role === 'toolResult' ? 'tool_result' : m.role,
    content: src.map(p => p.type === 'toolCall'
      ? { type: 'tool_call', id: p.id, name: p.name, input: p.arguments || {} }
      : { type: p.type === 'thinking' ? 'thinking' : 'text', text: p.thinking || p.text || '' })
  });
}

const und = v => {
  if (Array.isArray(v)) return v.map(und);
  if (v && typeof v === 'object') { if (v.__pieces) return v.__pieces.join(''); const o = {}; for (const k in v) o[k] = und(v[k]); return o; }
  return v;
};
const re = [];
for (const e of doc.events) {
  const out = [];
  for (const p of e.content) {
    if (p.type === 'tool_call') { out.push({ type: 'tool_call', id: p.id, name: p.name, input: und(p.input) }); continue; }
    const prev = out[out.length - 1];
    if (p.cont && prev && prev.type === p.type) prev.text += p.text;
    else out.push({ type: p.type, text: p.text });
  }
  re.push({ role: e.role, content: out });
}

const a = JSON.stringify(ref), b = JSON.stringify(re);
console.log('events native:', ref.length, '| exported:', doc.events.length, '| reassembled identical:', a === b);
if (a !== b) {
  for (let i = 0; i < Math.max(ref.length, re.length); i++) if (JSON.stringify(ref[i]) !== JSON.stringify(re[i])) {
    console.log('first diff event', i, '\n ref:', JSON.stringify(ref[i]).slice(0, 400), '\n got:', JSON.stringify(re[i]).slice(0, 400)); break;
  }
}
const raw = fs.readFileSync(path.join(ROOT, 'hw3/argrishkina_hw3_session.json'), 'utf8');
const walk = v => typeof v === 'string' ? v.length : Array.isArray(v) ? Math.max(0, ...v.map(walk)) : (v && typeof v === 'object') ? Math.max(0, ...Object.values(v).map(walk)) : 0;
console.log('file KB', (raw.length / 1024).toFixed(0), '| max line', Math.max(...raw.split('\n').map(l => l.length)), '| longest string', walk(doc), '| content chars equal:', a.length === b.length, a.length);
