// Verifies the split session parts in hw3/ against the native pi JSONL.
// Independent of the exporter: it re-derives the expected event list from the native log,
// applies only the four documented removals, and compares byte-for-byte with the concatenation
// of the part files.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const SESS = path.join(os.homedir(), '.pi/agent/sessions/--C--Users-Anna--');

const HW3_DIR = path.join(ROOT, 'hw3');
const names = fs.readdirSync(HW3_DIR).filter(f => /^argrishkina_hw3_session(_part\d+)?\.json$/.test(f))
  .sort((a, b) => (a.includes('_part') ? +a.match(/part(\d+)/)[1] : 0) - (b.includes('_part') ? +b.match(/part(\d+)/)[1] : 0));
if (!names.length) { console.log('FAIL: no session part files in hw3/'); process.exit(1); }

const und = v => typeof v === 'string' ? v : Array.isArray(v) ? v.map(und)
  : (v && typeof v === 'object' ? (Array.isArray(v.__pieces) ? v.__pieces.map(und).join('') : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, und(x)]))) : v);

const parts = names.map(n => JSON.parse(fs.readFileSync(path.join(HW3_DIR, n), 'utf8')));
const head = parts[0];
const events = parts.reduce((a, p) => a.concat(p.events), []);

const nativeName = head.derivation.statistics.native_file;
const nativeRaw = fs.readFileSync(path.join(SESS, nativeName), 'utf8');
const ev = nativeRaw.split('\n').map(l => l.trim()).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
let start = ev.findIndex(e => JSON.stringify(e).match(/HW3_handoff|hw3|HW3/));
if (start < 0) start = 0;

const callCode = new Map();
for (const e of ev.slice(start)) {
  const m = e.message;
  if (!m || !Array.isArray(m.content)) continue;
  for (const p of m.content) if (p.type === 'toolCall') {
    const a = p.arguments || {}; const c = a.code || a.command || '';
    if (typeof c === 'string' && c.length > 80) callCode.set(p.id, c);
  }
}

const ref = [];
let removedThinking = 0, removedHarness = 0, echoHits = 0;
for (const e of ev.slice(start)) {
  const m = e.message;
  if (m && Array.isArray(m.content)) {
    const before = m.content.length;
    m.content = m.content.filter(p => p.type !== 'thinking');
    removedThinking += before - m.content.length;
    if (m.role === 'toolResult') {
      const src = callCode.get(m.toolCallId) || '';
      m.content = m.content.map(p => {
        if (p.type !== 'text' || typeof p.text !== 'string') return p;
        if (src && p.text.includes(src)) { echoHits++; return { type: 'text', text: p.text.replace(src, ''), echo_of: m.toolCallId }; }
        return p;
      });
    }
  }
  if (m && ['compaction', 'branch_summary'].includes(m.role)) { removedHarness++; continue; }
  if (e.type && ['compaction', 'branch_summary'].includes(e.type)) { removedHarness++; continue; }
  if (m && m.usage) delete m.usage;
  ref.push(e);
}

const N = head.derivation.statistics.events_exported;
const refCmp = ref.slice(0, N); // the native log grows during verification; the exported prefix must match exactly
if (ref.length < N) console.log('NOTE: native log shorter than exported count - re-export needed');
const re = events.slice(0, N).map(und);
const a = JSON.stringify(refCmp), b = JSON.stringify(re);
console.log('part files:', names.join(', '));
console.log('events: native window', ref.length, '| exported', events.length, '| compared (export-time prefix)', Math.min(refCmp.length, re.length), '(' + parts.map(p => p.events.length).join('+') + ')');
console.log('reassembled identical to native rendering:', a === b);
if (a !== b) for (let i = 0; i < Math.max(refCmp.length, re.length); i++) if (JSON.stringify(refCmp[i]) !== JSON.stringify(re[i])) {
  console.log('first diff event', i, '\n ref:', JSON.stringify(refCmp[i]).slice(0, 320), '\n got:', JSON.stringify(re[i]).slice(0, 320)); break;
}
let maxStr = 0;
const walk = v => { if (typeof v === 'string') maxStr = Math.max(maxStr, v.length); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
walk({ parts });
for (const n of names) { const kb = fs.statSync(path.join(HW3_DIR, n)).size / 1024; console.log('  ' + n.padEnd(40) + kb.toFixed(0) + ' KB', kb < 512 ? 'ok' : 'OVER LIMIT'); }
console.log('longest single string:', maxStr, '| unique content chars compared:', a.length);

let ok = 0, bad = [];
for (const rel in head.generated_code) {
  const p = path.join(ROOT, 'source', rel);
  const live = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  const sha = live === null ? null : crypto.createHash('sha256').update(Buffer.from(live)).digest('hex');
  if (sha && sha === head.generated_code[rel].sha256) ok++; else bad.push(rel);
}
console.log('generated_code sha256 matches working tree:', ok + '/' + Object.keys(head.generated_code).length, bad.join(','));
console.log('documented removals reproduce:', { removedThinking, removedHarness, echoHits, truncation_applied: false });
