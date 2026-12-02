// Split the exported session into files that each stay under the 512 KB upload cap.
// Nothing is dropped: the events array is cut at event boundaries, every part is numbered,
// and the unsplit document is kept in evidence/. paper/check_session.js verifies that the
// parts concatenated in order equal the native log.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FULL = path.join(ROOT, 'hw3/argrishkina_hw3_session.json');
const ARCHIVE = path.join(ROOT, 'evidence/argrishkina_hw3_session_full.json');
const BUDGET = Number(process.env.BUDGET || 420000); // margin below the 512 KB cap
const doc = JSON.parse(fs.readFileSync(FULL, 'utf8'));

// keep the unsplit document first, before anything in hw3/ is rewritten or removed
fs.mkdirSync(path.dirname(ARCHIVE), { recursive: true });
fs.copyFileSync(FULL, ARCHIVE);

const parts = [];
let chunk = [], acc = 0;
for (const e of doc.events) {
  const b = Buffer.byteLength(JSON.stringify(e));
  if (acc + b > BUDGET && chunk.length) { parts.push(chunk); chunk = []; acc = 0; }
  chunk.push(e); acc += b;
}
if (chunk.length) parts.push(chunk);

const base = path.basename(FULL, '.json');
if (parts.length === 1) { console.log('single file, no split needed:', base + '.json', (fs.statSync(FULL).size / 1024).toFixed(0) + ' KB'); process.exit(0); }

const names = parts.map((_, i) => base + '_part' + (i + 1) + '.json');
parts.forEach((p, i) => {
  const file = path.join(ROOT, 'hw3', names[i]);
  const d = i === 0
    ? Object.assign({}, doc, {
      derivation: Object.assign({}, doc.derivation, {
        split_into_files: parts.length,
        split_reason: 'the platform accepts at most 512 KB per file and 20 files; this session holds more unique content than one such file can carry, so the event array is cut at event boundaries into numbered parts instead of being truncated',
        part_files: names,
        reassemble: 'concatenate the events arrays of the part files in the order listed; paper/check_session.js verifies the result against the native log',
        unsplit_copy: 'evidence/argrishkina_hw3_session_full.json'
      }),
      events: p
    })
    : {
      continuation_of: base + '.json', part: i + 1, of: parts.length,
      note: 'events only; join the events arrays of all parts in file order to reconstruct the log',
      events: p
    };
  fs.writeFileSync(file, JSON.stringify(d));
});
fs.unlinkSync(FULL); // the over-limit single file is replaced by its parts
console.log('split into', parts.length, 'files:');
for (const n of names) console.log('  ' + n.padEnd(40) + (fs.statSync(path.join(ROOT, 'hw3', n)).size / 1024).toFixed(0) + ' KB');
console.log('events per part:', parts.map(p => p.length).join(' + '), '=', doc.events.length);
