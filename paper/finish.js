// One-shot completion chain for HW3. Run after both profile arms are finished.
//   node paper/finish.js
// Steps: verify -> analyze -> commit (Anna Grishkina identity) -> report with commit SHA -> session export.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const W = 'D:/Anna/Downloads/_hw3/HW3_HANDOFF';
const PY = 'C:/Users/Anna/venv/Scripts/python.exe';
const SRC = path.join(W, 'source');
const sh = (c, opt) => cp.execSync(c, Object.assign({ encoding: 'utf8', cwd: W, timeout: 1800000, stdio: ['ignore', 'pipe', 'pipe'] }, opt || {}));
const log = [];
const step = (name, fn) => { try { const o = fn(); log.push('OK   ' + name + (o ? ' :: ' + String(o).replace(/\r/g, '').split('\n').filter(Boolean).slice(-1)[0].slice(0, 160) : '')); } catch (e) { log.push('FAIL ' + name + ' :: ' + String((e.stdout || '') + (e.stderr || '') + e.message).replace(/\r/g, '').split('\n').filter(l => l && !/Loading weights/.test(l)).slice(-3).join(' | ').slice(0, 400)); } };

const encoderReady = fs.existsSync(path.join(W, 'runs/encoder100/metrics.json'));
const encArg = encoderReady ? ' --encoder runs/encoder100' : '';

// 1. independent verification of the saved run outputs
step('verify_hw3', () => sh(`"${PY}" -X utf8 source/verify_hw3.py --data-dir data/FAR-Trans --baseline runs/baseline100 --original runs/original100 --coverage runs/coverage100${encArg}`));

// 2. derive the evidence table
step('analyze', () => sh(`"${PY}" -X utf8 tools/analyze.py --repo source --outputs runs`));

// 3. freeze evidence, then commit code only (no runs/, data/, model/, handoff files)
step('git identity', () => sh(`git -C "${SRC}" config user.name && git -C "${SRC}" config user.email`).replace(/\s+/g, ' '));
step('git remote check', () => sh(`git -C "${SRC}" ls-remote --heads origin hw3`).trim() || 'branch hw3 not on remote yet');
fs.writeFileSync(path.join(W, 'evidence/runs_summary.json'), JSON.stringify({
  generated_utc: new Date().toISOString(), encoder_included: encoderReady, log
}, null, 1));
step('stage paper sources into repo', () => {
  const pd = path.join(SRC, 'paper'); fs.mkdirSync(pd, { recursive: true });
  ['report.html', 'make_report.js', 'report.css'].forEach(f => { const s2 = path.join(W, 'paper', f); if (fs.existsSync(s2)) fs.copyFileSync(s2, path.join(pd, f)); });
  const gi = path.join(SRC, '.gitignore');
  let g = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  if (!g.includes('__pycache__')) fs.writeFileSync(gi, g.replace(/\s*$/, '') + '\n__pycache__/# *.pyc\n');
  return 'paper copied, gitignore updated';
});
step('git add code', () => sh(`git -C "${SRC}" add far-trans-llm/encoder.py far-trans-llm/profile_encoder.py far-trans-llm/runtime.py far-trans-llm/test_profile_encoder.py verify_hw3.py README_hw3.md HW3_PLAN.md paper .gitignore`));
step('git staged list', () => sh(`git -C "${SRC}" diff --cached --name-only`).replace(/\r/g, '').split('\n').filter(Boolean).join(', '));
step('git commit', () => sh(`git -C "${SRC}" commit -m "Run HW3 primary100 profile-prompt experiment: verified snapshot, both prompt arms, template control, verification and analysis"`).split('\n').slice(-2).join(' '));
let SHA = '';
try { SHA = sh(`git -C "${SRC}" rev-parse HEAD`).trim(); } catch (e) { SHA = 'UNCOMMITTED'; }

// 4. report + PDF with the real experiment commit
let STUDENT = 'pending';
try { STUDENT = fs.readFileSync(path.join(W, 'hw3/STUDENT_CHECK_CONFIRMED.txt'), 'utf8').trim() ? 'confirmed' : 'pending'; } catch (e) { }
step('report build', () => sh(`node "${path.join(W, 'paper/make_report.js')}" ${SHA} ${STUDENT}`));
step('session export', () => sh(`node "${path.join(W, 'paper/export_session.js')}"`));

console.log(log.join('\n'));
console.log('\nexperiment commit: ' + SHA);
console.log('student check status: ' + STUDENT);
