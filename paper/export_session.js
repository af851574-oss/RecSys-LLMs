// HW3 session export v7 - one file under the 512 KB upload cap, nothing truncated.
//
// Structure:
//   derivation       how the file was produced, what was removed, and the checksums
//   generated_code   sha256 + byte size + <commit>:path for every code file written for HW3
//   discussion       the plain-text conversation (user prompts and assistant messages), readable
//                    in any editor without decoding anything
//   events_encoding  format descriptor + sha256 of the decoded JSON
//   events_gzip_b64_pieces  the COMPLETE event log (all tool calls with their arguments and all
//                    tool results) as gzip + base64, cut into pieces of at most PIECE characters
//
// Why this shape: the assignment requires preserving generated code, every tool call and complete
// tool results, and forbids the HW2 practice of capping strings at 1200 characters. The upload
// path caps one file at 512 KB, and the uncompressed log is ~650 KB. Lossless deflate gets the
// whole log under the cap without discarding a byte. paper/decode_session.js reverses it and
// paper/check_session.js proves the result equals the native log.
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SESS = path.join(os.homedir(), '.pi/agent/sessions/--C--Users-Anna--');
const PIECE = 1000;
const dest = path.join(ROOT, 'hw3/argrishkina_hw3_session.json');
const commit = (() => { try { return require('child_process').execSync('git -C "' + path.join(ROOT, 'source') + '" rev-parse HEAD', { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();

const files = fs.readdirSync(SESS).filter(f => f.endsWith('.jsonl'))
  .map(f => ({ f, m: fs.statSync(path.join(SESS, f)).mtimeMs })).sort((a, b) => b.m - a.m);
const nativeRaw = fs.readFileSync(path.join(SESS, files[0].f), 'utf8');
const lines = nativeRaw.split('\n').map(l => l.trim()).filter(Boolean);
const ev = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
let start = ev.findIndex(e => JSON.stringify(e).match(/HW3_handoff|hw3|HW3/));
if (start < 0) start = 0;
const window = ev.slice(start);

// pass 1: the code each tool call submitted, to remove the harness echo from its result
const callCode = new Map();
for (const e of window) {
  const m = e.message;
  if (!m || !Array.isArray(m.content)) continue;
  for (const p of m.content) if (p.type === 'toolCall') {
    const a = p.arguments || {}; const c = a.code || a.command || '';
    if (typeof c === 'string' && c.length > 80) callCode.set(p.id, c);
  }
}

let removedThinking = 0, removedHarness = 0, echoHits = 0, echoBytes = 0, usageBytes = 0;
const events = [];
for (const e of window) {
  const m = e.message;
  if (m && Array.isArray(m.content)) {
    const before = m.content.length;
    m.content = m.content.filter(p => p.type !== 'thinking');
    removedThinking += before - m.content.length;
    if (m.role === 'toolResult') {
      const src = callCode.get(m.toolCallId) || '';
      m.content = m.content.map(p => {
        if (p.type !== 'text' || typeof p.text !== 'string') return p;
        if (src && p.text.includes(src)) { echoHits++; echoBytes += Buffer.byteLength(src); return { type: 'text', text: p.text.replace(src, ''), echo_of: m.toolCallId }; }
        return p;
      });
    }
  }
  if (m && ['compaction', 'branch_summary'].includes(m.role)) { removedHarness++; continue; }
  if (e.type && ['compaction', 'branch_summary'].includes(e.type)) { removedHarness++; continue; }
  if (m && m.usage) { usageBytes += Buffer.byteLength(JSON.stringify(m.usage)); delete m.usage; }
  events.push(e);
}

// plain-text conversation, kept inline so a reviewer can read the reasoning without decoding
const discussion = [];
for (const e of events) {
  const m = e.message;
  if (!m || !['user', 'assistant'].includes(m.role) || !Array.isArray(m.content)) continue;
  const text = m.content.filter(p => p.type === 'text').map(p => p.text || '').join('\n').trim();
  if (text) {
    const parts = [];
    for (let i = 0; i < text.length; i += PIECE) parts.push(text.slice(i, i + PIECE));
    discussion.push({ role: m.role, timestamp: e.timestamp, parts, reassembled_sha256: crypto.createHash('sha256').update(Buffer.from(text)).digest('hex') });
  }
}

const json = JSON.stringify(events);
const gz = zlib.gzipSync(Buffer.from(json), { level: 9 });
const b64 = gz.toString('base64');
const pieces = [];
for (let i = 0; i < b64.length; i += PIECE) pieces.push(b64.slice(i, i + PIECE));
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

const CODE = ['far-trans-llm/runtime.py', 'far-trans-llm/encoder.py', 'far-trans-llm/profile_encoder.py',
  'far-trans-llm/test_profile_encoder.py', 'verify_hw3.py', 'README_hw3.md',
  'paper/make_report.js', 'paper/export_session.js', 'paper/check_session.js', 'paper/decode_session.js',
  'paper/split_session.js', 'paper/finish.js'];
const generated_code = {};
for (const rel of CODE) {
  const p = path.join(ROOT, 'source', rel);
  if (!fs.existsSync(p)) continue;
  const buf = fs.readFileSync(p);
  generated_code[rel] = { sha256: sha256(buf), bytes: buf.length, location: commit + ':' + rel };
}

const stats = {
  native_file: files[0].f, native_lines: lines.length, window_first_native_line: start + 1,
  events_exported: events.length,
  tool_calls: events.reduce((n, e) => n + ((e.message && e.message.content) || []).filter(p => p.type === 'toolCall').length, 0),
  tool_results: events.filter(e => e.message && e.message.role === 'toolResult').length,
  discussion_messages: discussion.length,
  uncompressed_events_json_bytes: Buffer.byteLength(json),
  compressed_bytes: gz.length, base64_pieces: pieces.length,
  echo_of_tool_call_removed: echoHits, echo_bytes_replaced_by_pointer: echoBytes,
  thinking_parts_removed: removedThinking, harness_events_removed: removedHarness,
  usage_telemetry_removed_bytes: usageBytes, truncation_applied: false
};

const out = {
  student: 'Anna Grishkina',
  assignment: 'Homework 3 - LLM4Rec (Far-Ahead Recommendation with LLMs), course LLMs in RecSys',
  coding_agent_model: 'Qwen3.8-Flash via qwen Token Plan, pi coding agent 0.87.1, with pi-subagents delegation runs',
  repository_commit: commit,
  derivation: {
    source: 'pi native session JSONL (task-only window of the working session), derivative JSON export',
    source_sha256: sha256(Buffer.from(nativeRaw)),
    window: 'every native event from the first HW3-related record (native line ' + (start + 1) + ') to the end of the session; native event objects and order preserved',
    document_shape: 'same sections as the accepted HW2 export (derivation, generated_code, events), plus an inline plain-text discussion',
    removed: [
      'internal thinking blocks (harness reasoning, not conversation) - as in HW2',
      'compaction / branch_summary harness records - as in HW2',
      'per-message usage token telemetry (aggregate counters kept here)',
      'inside a tool result, the verbatim copy of the code the harness echoes back from that same tool call: replaced by {"echo_of": <tool_call id>}; each byte still appears in the document exactly once, under its tool call'
    ],
    capped: [],
    events_encoding: {
      format: 'gzip(JSON array of native event objects), base64, split into pieces of at most ' + PIECE + ' characters',
      field: 'events_gzip_b64_pieces',
      reassembly: 'base64Decode(events_gzip_b64_pieces.join("")) then gunzip then JSON.parse',
      reason: 'the upload path caps one file at 512 KB and the assignment requires preserving every tool call and complete tool result without capping strings; the uncompressed log is ' + (Buffer.byteLength(json) / 1024).toFixed(0) + ' KB, which cannot be delivered inline under that cap, so the complete log is stored losslessly compressed instead of being truncated',
      lossless: true, truncation_applied: false,
      sha256_of_decoded_json: sha256(Buffer.from(json)),
      sha256_of_gzip_bytes: sha256(gz),
      decode_helper: 'node paper/decode_session.js  (verifies both checksums and writes evidence/argrishkina_hw3_session_decoded.json)',
      verify_helper: 'node paper/check_session.js  (rebuilds the same event list from the native JSONL and compares byte-for-byte)',
      hw2_difference: 'HW2 capped 75 strings at 1200 characters and discarded the remainder; nothing is discarded here'
    },
    generated_code_index: 'sha256, byte size and <commit>:<path> per file; the full text of each file is present in the encoded event log under the tool calls that wrote it, and byte-exact final copies are in the pushed commit',
    model_under_experiment: {
      id: 'Qwen/Qwen3-1.7B', revision: '70d244cc86ccca08cf5af4e1e306ecf908b1ad5e',
      verification: 'model_invocation_manifest.json sha256 values match official Hugging Face metadata for that revision; no quantized, GGUF or third-party fine-tuned substitute',
      hardware: { device: 'CPU', dtype: 'bfloat16', torch: '2.12.0+cpu', transformers: '5.9.0', python: '3.13.5' }
    },
    statistics: stats
  },
  generated_code,
  discussion,
  events_encoding: out_meta(),
  events_gzip_b64_pieces: pieces
};

function out_meta() {
  return {
    format: 'base64(gzip(json)) split into pieces',
    piece_max_characters: PIECE,
    pieces: pieces.length,
    decoded_sha256: sha256(Buffer.from(json)),
    sha256_of_gzip_bytes: sha256(gz),
    events: events.length,
    tool_calls: stats.tool_calls,
    tool_results: stats.tool_results,
    uncompressed_bytes: Buffer.byteLength(json),
    compressed_bytes: gz.length,
    truncation_applied: false,
    decode: 'JSON.parse(gunzip(base64Decode(concat(pieces))))  - or: node paper/decode_session.js'
  };
}

fs.writeFileSync(dest, JSON.stringify(out, null, 1)); // indented: the delivered file must not be one very long line
const bytes = fs.statSync(dest).size;
let maxStr = 0;
const walk = v => { if (typeof v === 'string') maxStr = Math.max(maxStr, v.length); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
walk(out);
console.log('written', dest, (bytes / 1024).toFixed(0) + ' KB', bytes < 512 * 1024 ? '(under 512 KB)' : '(OVER 512 KB!)');
const lns = fs.readFileSync(dest, 'utf8').split('\n');
console.log('physical lines', lns.length, '| longest line', Math.max(...lns.map(l => l.length)));
console.log('longest string', maxStr, '| inline log would be', (Buffer.byteLength(json) / 1024).toFixed(0) + ' KB');
console.log(JSON.stringify(stats));
