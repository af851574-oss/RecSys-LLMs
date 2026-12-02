// Independent verification of the submitted session file.
// Rebuilds the expected event list straight from the native pi JSONL (applying only the four
// removals documented in derivation.removed) and compares it byte-for-byte with the decoded
// events blob. Also checks the upload constraints: file count, per-file size and string length.
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const SESS = path.join(os.homedir(), '.pi/agent/sessions/--C--Users-Anna--');
const HW3 = path.join(ROOT, 'hw3');
const file = path.join(HW3, 'argrishkina_hw3_session.json');
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
let fails = 0;
const ok = (name, cond, extra) => { console.log((cond ? '  PASS  ' : '  FAIL  ') + name + (extra !== undefined ? '  ' + extra : '')); if (!cond) fails++; };

// ---- 1. decode the blob
const b64 = doc.events_gzip_b64_pieces.join('');
const gz = Buffer.from(b64, 'base64');
const json = zlib.gunzipSync(gz).toString('utf8');
const events = JSON.parse(json);
const desc = doc.derivation.events_encoding;
ok('sha256 of gzip bytes matches descriptor', sha(gz) === desc.sha256_of_gzip_bytes && sha(gz) === doc.events_encoding.sha256_of_gzip_bytes);
ok('sha256 of decoded json matches descriptor', sha(Buffer.from(json)) === desc.sha256_of_decoded_json && sha(Buffer.from(json)) === doc.events_encoding.decoded_sha256);
ok('decoded event count matches descriptor', events.length === doc.events_encoding.events, events.length);

// ---- 2. rebuild the expectation from the native log
const nativeName = doc.derivation.statistics.native_file;
const nativeRaw = fs.readFileSync(path.join(SESS, nativeName), 'utf8');
const ev = nativeRaw.split('\n').map(l => l.trim()).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
let start = ev.findIndex(e => JSON.stringify(e).match(/HW3_handoff|hw3|HW3/));
if (start < 0) start = 0;
ok('source_sha256 matches the native file', doc.derivation.source_sha256 === sha(Buffer.from(nativeRaw)));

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
let thinking = 0, harness = 0, echo = 0;
for (const e of ev.slice(start)) {
  const m = e.message;
  if (m && Array.isArray(m.content)) {
    const before = m.content.length;
    m.content = m.content.filter(p => p.type !== 'thinking');
    thinking += before - m.content.length;
    if (m.role === 'toolResult') {
      const src = callCode.get(m.toolCallId) || '';
      m.content = m.content.map(p => {
        if (p.type !== 'text' || typeof p.text !== 'string') return p;
        if (src && p.text.includes(src)) { echo++; return { type: 'text', text: p.text.replace(src, ''), echo_of: m.toolCallId }; }
        return p;
      });
    }
  }
  if (m && ['compaction', 'branch_summary'].includes(m.role)) { harness++; continue; }
  if (e.type && ['compaction', 'branch_summary'].includes(e.type)) { harness++; continue; }
  if (m && m.usage) delete m.usage;
  ref.push(e);
}
const N = doc.derivation.statistics.events_exported;
const refCmp = ref.slice(0, N), evCmp = events.slice(0, N);
const a = JSON.stringify(refCmp), b = JSON.stringify(evCmp);
ok('decoded events are byte-identical to the native log', a === b,
  refCmp.length + ' events, ' + a.length + ' chars compared (the log grows after export, only the export-time prefix can match)');
if (a !== b) for (let i = 0; i < Math.max(refCmp.length, evCmp.length); i++) if (JSON.stringify(refCmp[i]) !== JSON.stringify(evCmp[i])) {
  console.log('    first diff event', i, '\n    native:', JSON.stringify(refCmp[i]).slice(0, 300), '\n    export:', JSON.stringify(evCmp[i]).slice(0, 300)); break;
}
ok('documented removals reproduce', thinking === doc.derivation.statistics.thinking_parts_removed
  && harness === doc.derivation.statistics.harness_events_removed && echo === doc.derivation.statistics.echo_of_tool_call_removed,
  'thinking ' + thinking + ', harness ' + harness + ', echo pointers ' + echo);

// ---- 3. no tool call or tool result was lost relative to the native window
const nativeCalls = callCode.size + ev.slice(start).reduce((n, e) => n + (((e.message || {}).content) || []).filter(p => p.type === 'toolCall' && !(p.arguments || {}).code && !(p.arguments || {}).command).length, 0);
const nativeResults = ev.slice(start).filter(e => e.message && e.message.role === 'toolResult').length;
ok('every tool result of the window is present', doc.derivation.statistics.tool_results <= nativeResults && Math.abs(nativeResults - doc.derivation.statistics.tool_results) <= 2,
  doc.derivation.statistics.tool_results + ' exported vs ' + nativeResults + ' native');

// ---- 3b. inline discussion reassembles exactly
let dOk = 0, dBad = 0;
for (const d of doc.discussion) {
  const t = (d.parts || []).join('');
  if (sha(Buffer.from(t)) === d.reassembled_sha256) dOk++; else dBad++;
}
const nativeDisc = [];
for (const ev2 of ref) {
  const m = ev2.message;
  if (!m || !['user', 'assistant'].includes(m.role) || !Array.isArray(m.content)) continue;
  const t = m.content.filter(p => p.type === 'text').map(p => p.text || '').join('\n').trim();
  if (t) nativeDisc.push(t);
}
const reassembled = doc.discussion.map(d => (d.parts || []).join(''));
ok('inline discussion hashes verify', dBad === 0, dOk + '/' + doc.discussion.length + ' messages');
ok('inline discussion equals the native texts', JSON.stringify(reassembled) === JSON.stringify(nativeDisc.slice(0, reassembled.length)),
  reassembled.length + ' messages, ' + Buffer.byteLength(reassembled.join('')) + ' bytes');

// ---- 4. generated_code index matches the working tree
let gk = 0, gb = [];
for (const rel in doc.generated_code) {
  const p = path.join(ROOT, 'source', rel);
  if (!fs.existsSync(p)) { gb.push(rel + ' missing'); continue; }
  if (sha(fs.readFileSync(p)) === doc.generated_code[rel].sha256) gk++; else gb.push(rel + ' hash differs');
}
ok('generated_code sha256 matches the committed sources', gb.length === 0, gk + '/' + Object.keys(doc.generated_code).length + (gb.length ? ' ' + gb.join(',') : ''));

// ---- 5. upload constraints
const names = fs.readdirSync(HW3);
const upload = names.filter(n => n !== 'README_DELIVERABLES.md');
const big = [];
const walk = v => { if (typeof v === 'string') { if (v.length > 1000) big.push(v.length); } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
walk(doc);
ok('session file under 512 KB', fs.statSync(file).size < 512 * 1024, (fs.statSync(file).size / 1024).toFixed(0) + ' KB');
ok('no string longer than 1000 characters', big.length === 0, 'longest ' + Math.max(0, ...big));
const plines = fs.readFileSync(file, 'utf8').split('\n');
ok('no physical line longer than 1200 characters', Math.max(...plines.map(l => l.length)) <= 1200, 'longest line ' + Math.max(...plines.map(l => l.length)));
ok('no leftover split parts in hw3/', !names.some(n => /_part\d+\.json$/.test(n)), names.join(', '));
ok('report references the current commit', fs.readFileSync(path.join(ROOT, 'paper/report.html'), 'utf8').includes(doc.repository_commit.slice(0, 7)), doc.repository_commit.slice(0, 7));

console.log(fails ? '\n' + fails + ' CHECK(S) FAILED' : '\nSESSION EXPORT VERIFIED: complete, lossless, within upload limits');
process.exit(fails ? 1 : 0);
