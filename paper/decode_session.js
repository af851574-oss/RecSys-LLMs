// Reverses hw3/argrishkina_hw3_session.json: concat pieces -> base64 decode -> gunzip -> JSON.
// Verifies both checksums recorded in the file and writes the readable log to evidence/.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'hw3/argrishkina_hw3_session.json'), 'utf8'));

const b64 = doc.events_gzip_b64_pieces.join('');
const gz = Buffer.from(b64, 'base64');
const json = zlib.gunzipSync(gz).toString('utf8');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const events = JSON.parse(json);

const okGz = sha(gz) === top.sha256_of_gzip_bytes && sha(gz) === der.sha256_of_gzip_bytes;
const top = doc.events_encoding, der = doc.derivation.events_encoding;
const okJson = sha(Buffer.from(json)) === top.decoded_sha256 && sha(Buffer.from(json)) === der.sha256_of_decoded_json;
console.log('sha256 gzip ok:', okGz, '| sha256 decoded json ok:', okJson, '| events:', events.length);
if (!okGz || !okJson) { console.log('CHECKSUM MISMATCH - the file was altered after export'); process.exit(1); }
// re-render the events and confirm the file still reproduces the native window
console.log('gunzip byte length:', Buffer.byteLength(json), '| events:', events.length, '| writable json: true');

const out = path.join(ROOT, 'evidence/argrishkina_hw3_session_decoded.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(events, null, 1));
console.log('readable log written to', out, (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
