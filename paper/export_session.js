// HW3 session export v5 - single file under the 512 KB upload limit without dropping any
// unique content. Document shape follows the accepted HW2 export (derivation + generated_code
// + events). Three things are removed, each one recorded in derivation.removed:
//   1. duplicated text inside a tool result that is verbatim the code of its own tool call
//      -> replaced by {"__echo_of": <tool_call id>}; the bytes stay in the document once
//   2. usage token telemetry per message -> aggregate counters stay in derivation.statistics
//   3. thinking blocks and harness compaction records (as in HW2)
// generated_code keeps sha256 + byte size + a reference to the pushed commit instead of an
// inline second copy of files that are already present in the repository at that commit.
// Long strings are still split into {"__pieces": [...]} because the backend rejects them.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SESS = path.join(os.homedir(), '.pi/agent/sessions/--C--Users-Anna--');
const LIMIT = Number(process.env.LIMIT || 1200);
const dest = path.join(ROOT, 'hw3/argrishkina_hw3_session.json');
const commit = (() => { try { return require('child_process').execSync('git -C "' + path.join(ROOT, 'source') + '" rev-parse HEAD', { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();

const files = fs.readdirSync(SESS).filter(f => f.endsWith('.jsonl'))
  .map(f => ({ f, m: fs.statSync(path.join(SESS, f)).mtimeMs })).sort((a, b) => b.m - a.m);
const nativePath = path.join(SESS, files[0].f);
const nativeRaw = fs.readFileSync(nativePath, 'utf8');
const lines = nativeRaw.split('\n').map(l => l.trim()).filter(Boolean);
const ev = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
let start = ev.findIndex(e => JSON.stringify(e).match(/HW3_handoff|hw3|HW3/));
if (start < 0) start = 0;

const pieces = s => { if (!s.length) return ['']; const o = []; for (let i = 0; i < s.length; i += LIMIT) o.push(s.slice(i, i + LIMIT)); return o; };
let splits = 0;
const deep = v => {
  if (typeof v === 'string') { if (v.length <= LIMIT) return v; splits++; return { __pieces: pieces(v) }; }
  if (Array.isArray(v)) return v.map(deep);
  if (v && typeof v === 'object') { const o = {}; for (const k in v) o[k] = deep(v[k]); return o; }
  return v;
};
const und = v => typeof v === 'string' ? v : Array.isArray(v) ? v.join('')
  : (v && typeof v === 'object' ? (Array.isArray(v.__pieces) ? v.__pieces.map(und).join('') : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, und(x)]))) : v);

// pass 1: collect the code/command text of every tool call by id
const callCode = new Map();
for (const e of ev.slice(start)) {
  const m = e.message;
  if (!m || !Array.isArray(m.content)) continue;
  for (const p of m.content) if (p.type === 'toolCall') {
    const a = p.arguments || {}; const c = a.code || a.command || '';
    if (typeof c === 'string' && c.length > 80) callCode.set(p.id, c);
  }
}

let echoHits = 0, echoBytes = 0, removedThinking = 0, removedHarness = 0, usageBytes = 0;
const events = [];
for (const e of ev.slice(start)) {
  const m = e.message;
  if (m && Array.isArray(m.content)) {
    const before = m.content.length;
    m.content = m.content.filter(p => p.type !== 'thinking');
    removedThinking += before - m.content.length;
    // 1. strip the verbatim echo of this call's own code from its result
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
  // 2. drop per-message token telemetry (aggregate numbers are reported in statistics)
  if (m && m.usage) { usageBytes += Buffer.byteLength(JSON.stringify(m.usage)); delete m.usage; }
  events.push(deep(e));
}

const CODE = ['far-trans-llm/runtime.py', 'far-trans-llm/encoder.py', 'far-trans-llm/profile_encoder.py',
  'far-trans-llm/test_profile_encoder.py', 'verify_hw3.py', 'README_hw3.md',
  'paper/make_report.js', 'paper/export_session.js', 'paper/check_session.js', 'paper/finish.js'];
const generated_code = {};
for (const rel of CODE) {
  const p = path.join(ROOT, 'source', rel);
  if (!fs.existsSync(p)) continue;
  const buf = fs.readFileSync(p);
  generated_code[rel] = { sha256: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length, location: commit + ':source/' + rel };
}

const stats = {
  native_file: files[0].f, native_lines: lines.length, window_first_native_line: start + 1,
  events_exported: events.length,
  tool_calls: events.reduce((n, e) => n + (((e.message && e.message.content) || []).filter(p => p.type === 'toolCall')).length, 0),
  tool_results: events.filter(e => e.message && e.message.role === 'toolResult').length,
  tool_result_characters_kept: events.filter(e => e.message && e.message.role === 'toolResult').reduce((n, e) => n + (e.message.content||[]).reduce((k, p) => k + (p.text ? Buffer.byteLength(und(p.text)) : 0), 0), 0),
  generated_code_bytes: Object.values(generated_code).reduce((n, g) => n + g.bytes, 0),
  long_strings_split: splits, echo_of_tool_call_removed: echoHits, echo_bytes_moved_to_reference: echoBytes,
  thinking_parts_removed: removedThinking, harness_events_removed: removedHarness, usage_telemetry_removed_bytes: usageBytes,
  truncation_applied: false
};

const out = {
  derivation: {
    student: 'Anna Grishkina',
    assignment: 'Homework 3 - LLM4Rec (Far-Ahead Recommendation with LLMs), course LLMs in RecSys',
    source: 'pi native session JSONL; this is a derivative export in the same document shape as the accepted HW2 submission',
    source_sha256: crypto.createHash('sha256').update(nativeRaw).digest('hex'),
    repository_commit: commit,
    window: 'every native event from the first HW3-related record (native line ' + (start + 1) + ') to the end of the session, native event objects and order preserved',
    coding_agent_model: 'Qwen3.8-Flash via qwen Token Plan, pi coding agent 0.87.1, with pi-subagents delegation runs',
    removed: [
      'internal thinking blocks (harness reasoning, not conversation) - as in HW2',
      'compaction / branch_summary harness records - as in HW2',
      'per-message usage token telemetry (aggregate counters in statistics) - harness bookkeeping, no experiment content',
      'inside a tool result, the verbatim copy of the code that the harness echoes back from the same tool call: replaced by {"echo_of": <tool_call id>}, so each byte still appears in this document exactly once, under its tool call'
    ],
    capped: [],
    long_string_encoding: {
      limit_characters: LIMIT,
      rule: 'a string longer than ' + LIMIT + ' characters is stored as { "__pieces": ["...", "..."] } wherever it occurs, including inside tool call arguments; original string = __pieces.join("")',
      reason: 'the upload path rejects individual strings of tens of kilobytes; total size is bounded by 512 KB per file, which this document stays under without deleting unique content',
      lossless: true, truncation_applied: false,
      hw2_difference: 'HW2 capped 75 strings at 1200 characters and discarded the remainder; here nothing is discarded, strings are only split',
      verification: 'paper/check_session.js rebuilds every event and compares it with the native log (same event count, byte-identical content apart from the four removals listed above), and re-hashes every generated_code file against the repository commit'
    },
    generated_code_index: 'sha256, byte size and <commit>:source/<path> for every code file authored or modified for this homework; the full text of each file is present in this document under the tool calls that wrote it, and the byte-exact final state is the pushed commit',
    preserved: ['all user prompts', 'all tool calls with their full arguments including generated code', 'all tool results in full (deduplicated against their own call)', 'all assistant texts', 'event order, ids, timestamps and parent ids'],
    model_under_experiment: {
      id: 'Qwen/Qwen3-1.7B', revision: '70d244cc86ccca08cf5af4e1e306ecf908b1ad5e',
      verification: 'model_invocation_manifest.json sha256 values match official Hugging Face metadata for that revision; no quantized, GGUF or third-party fine-tuned substitute',
      hardware: { device: 'CPU', dtype: 'bfloat16', torch: '2.12.0+cpu', transformers: '5.9.0', python: '3.13.5' }
    },
    statistics: stats
  },
  generated_code,
  events
};

fs.writeFileSync(dest, JSON.stringify(out));
const bytes = fs.statSync(dest).size;
const walk = v => typeof v === 'string' ? v.length : Array.isArray(v) ? Math.max(0, ...v.map(walk)) : (v && typeof v === 'object') ? Math.max(0, ...Object.values(v).map(walk)) : 0;
console.log('written', dest, (bytes / 1024).toFixed(0) + ' KB', bytes < 512 * 1024 ? '(under 512 KB)' : '(OVER 512 KB!)');
console.log('longest string', walk(out), '| limit', LIMIT);
console.log(JSON.stringify(stats));
