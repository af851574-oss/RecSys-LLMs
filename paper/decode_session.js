// Reviewer entry point: reverses hw3/argrishkina_hw3_session.json into a readable log.
// concat pieces -> base64 decode -> gunzip -> JSON, then verify the recorded checksums.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'hw3/argrishkina_hw3_session.json'), 'utf8'));

const gz = Buffer.from(doc.events_gzip_b64_pieces.join(''), 'base64');
const json = zlib.gunzipSync(gz).toString('utf8');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const events = JSON.parse(json);

const top = doc.events_encoding;
const der = doc.derivation.events_encoding;
const okGz = sha(gz) === top.sha256_of_gzip_bytes && sha(gz) === der.sha256_of_gzip_bytes;
const okJson = sha(Buffer.from(json)) === top.decoded_sha256 && sha(Buffer.from(json)) === der.sha256_of_decoded_json;
console.log('sha256 gzip ok:', okGz, '| sha256 decoded json ok:', okJson, '| events:', events.length);
if (!okGz || !okJson) { console.log('CHECKSUM MISMATCH - the file was altered after export'); process.exit(1); }

const out = path.join(ROOT, 'evidence/argrishkina_hw3_session_decoded.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(events, null, 1));
const toolCalls = events.reduce((n, e) => n + (((e.message || {}).content) || []).filter(p => p.type === 'toolCall').length, 0);
const results = events.filter(e => e.message && e.message.role === 'toolResult').length;
console.log('readable log:', out, (fs.statSync(out).size / 1024).toFixed(0) + ' KB |', toolCalls, 'tool calls,', results, 'tool results');
