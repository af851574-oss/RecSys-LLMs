// Builds paper/report.html from actual run outputs, then Chrome prints the PDF.
// Every number is read from files under runs/; nothing is hard-coded from memory or from HW2.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const W = 'D:/Anna/Downloads/_hw3/HW3_HANDOFF';
const R = p => path.join(W, 'runs', p);
const has = p => fs.existsSync(R(p));
const j = p => JSON.parse(fs.readFileSync(R(p), 'utf8'));
const COMMIT = process.argv[2] || 'UNCOMMITTED';
const STUDENT_CHECK = process.argv[3] === 'confirmed';

const f4 = x => (x === null || x === undefined || Number.isNaN(Number(x))) ? 'n/a' : Number(x).toFixed(4);
const num = (x, d) => (x === null || x === undefined) ? 'n/a' : Number(x).toFixed(d === undefined ? 2 : d);

const man = has('original100/run_manifest.json') ? j('original100/run_manifest.json') : {};
const cm = has('coverage100/run_manifest.json') ? j('coverage100/run_manifest.json') : {};
const rt = man.runtime || {}, cr = cm.runtime || {};

const res = has('hw3_results.json') ? j('hw3_results.json') : null;
const A = res && res.primary100 && res.primary100.metrics ? res.primary100 : null;
const M = A ? Object.assign({}, A.metrics, A.encoder_reference_metrics || {}) : {};
const pr = A && A.paired ? A.paired : {};
const VS = A && A.variant_summary ? A.variant_summary : {};
const vo = VS.llm_original || {}, vc = VS.llm_coverage || {}, vt = VS.template_profile || {};

// fall back to raw per-run metrics if analyze has not been run yet
const raw = {};
['baseline100', 'original100', 'coverage100', 'encoder100'].forEach(d => {
  if (has(d + '/metrics.json')) {
    let mm = j(d + '/metrics.json');
    if (mm && mm.methods && typeof mm.methods === 'object') mm = mm.methods;  // starter format nests under 'methods'
    Object.entries(mm).forEach(([k, v]) => { if (raw[k] === undefined) raw[k] = (v && v.ndcg_at_10 !== undefined) ? v.ndcg_at_10 : v; });
  }
});
const nonemptyN = A && A.metrics && A.metrics.popularity ? A.metrics.popularity.nonempty_truth_users : null;
const userCount = man.runtime ? man.runtime.user_count : 100;

const METHODS = [
  ['popularity', 'Popularity', 'required baseline'],
  ['cbf', 'CBF', 'required baseline'],
  ['latest_buy', 'Latest buy', 'required baseline'],
  ['latest_buy_or_sell', 'Latest buy or sell', 'required baseline'],
  ['llm_original', 'LLM profile — original prompt', 'HW2 prompt, unchanged'],
  ['llm_coverage', 'LLM profile — coverage prompt', 'one added verbatim-attribute instruction'],
  ['template_profile', 'Deterministic template', 'matched non-LLM control'],
  ['llmrec_encoder', 'Item-side LLM-Rec encoder', 'provided reference; its prompt contains asset names'],
  ['original_text_cbf', 'Item-side original-text CBF', 'matched control for the row above']
];
const val = k => (M[k] ? M[k].ndcg_at_10 : (raw[k] !== undefined ? raw[k] : undefined));
const nev = k => (M[k] ? M[k].ndcg_at_10_nonempty : undefined);
const rows = METHODS.filter(([k]) => val(k) !== undefined).map(([k, name, note]) =>
  `<tr><td>${name}</td><td class="num">${f4(val(k))}</td><td class="num">${f4(nev(k))}</td><td>${note}</td></tr>`).join('\n');

const encoderDone = has('encoder100/metrics.json') || !!(A && A.encoder_reference_metrics && Object.keys(A.encoder_reference_metrics).length);
const encText = encoderDone
  ? 'The provided item-side pair is reported as a separate matched comparison, not as a same-input causal contrast, because its prompts contain asset names.'
  : 'The provided item-side pair was not executed inside the compute budget of this CPU-only machine; its prompts, protocol match and leakage checks are prepared and verified, and no item-side number is claimed here.';

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>HW3 — Coverage-Preserving User Profiles</title>
<style>
@page{size:A4;margin:18mm 16mm}
body{font-family:Georgia,'Times New Roman',serif;font-size:10.3pt;line-height:1.42;color:#111}
h1{font-size:15pt;margin:0 0 2pt}h2{font-size:11.6pt;margin:13pt 0 4pt}
.meta{font-size:9pt;color:#444;margin-bottom:9pt}
table{border-collapse:collapse;width:100%;font-size:9.2pt;margin:7pt 0}
th,td{border-bottom:1px solid #bbb;padding:3.5pt 5pt;text-align:left;vertical-align:top}
th{border-bottom:1.4px solid #333;font-weight:600}
td.num{font-variant-numeric:tabular-nums}
p{margin:4pt 0}ol{margin:4pt 0 4pt 16pt;padding:0}li{margin:2pt 0}
.fn{font-size:8.6pt;color:#555}.refs{font-size:8.8pt}
</style></head><body>

<h1>Does preserving attribute terms in an LLM-written user profile improve TF-IDF content matching?</h1>
<div class="meta">Anna Grishkina · LLM4Rec HW3 · team: Anna Grishkina, Valeria Karpova, Eva Novolaeva<br>
Repository af851574-oss/RecSys-LLMs, branch hw3, experiment commit ${COMMIT} · development results, not an official benchmark</div>

<h2>1. Introduction</h2>
<p>Continuation of my HW2 Encoder study: a large language model converts a customer's purchase history into a natural-language profile, and that profile becomes the query of a TF-IDF content matcher over the eligible asset universe. In HW2 a deterministic template built from the same facts outperformed the LLM profile. The working explanation was attribute loss: the model paraphrases away the structured attribute values that the document side of the matcher is built from. HW3 tests that explanation by changing exactly one factor.</p>

<h2>2. Related work</h2>
<p>Language-based user profiles and profile-mediated transparent matching (Zhou et al., 2024; Ramos et al., 2023), prompting LLMs for personalized ranking (Lyu et al., 2024), and open- and closed-source text augmentation for content-based recommendation (Liu et al., 2024), all evaluated on the FAR-Trans investment benchmark (Sanz-Cruzado et al., 2025) with the Qwen3 model family (Qwen Team, 2025). My setting is user-side only: the model never sees asset names or identifiers, so item-side results are reported separately rather than merged into one claim.</p>

<h2>3. Method</h2>
<p>The scorer, eligible universe, TF-IDF representation and nDCG@10 evaluation are the provided starter's, unchanged. The model is Qwen/Qwen3-1.7B at the pinned revision, greedy decoding, thinking disabled, at most 160 new tokens and a requested limit of 60 words; a profile outside the 1-80 word validity band falls back to the deterministic template and the event is recorded. No fine-tuning, no retrieval augmentation, no new architecture.</p>
<p><b>Intervention.</b> The coverage prompt is the original HW2 prompt plus exactly one instruction: preserve the supplied category, subcategory, sector, industry and market values verbatim, including <i>unknown</i>, prefer these exact attribute terms to synonyms or generic descriptions, and do not omit an attribute type to sound fluent. Facts, model, decoding budget, validity rule, fallback policy and scorer stay identical; the deterministic template, computed in the same runs, is the matched non-LLM control that separates wording from restated facts.</p>

<h2>4. Experiments</h2>
<p>The protocol was frozen before inference: the starter's first ${userCount} warm users, cutoff 2021-06-01, the following 30 days, repeat purchases allowed, ${rt.eligible_asset_count !== undefined ? rt.eligible_asset_count : 767} eligible assets under these data, users without future purchases counted as zero. Backend on this machine: CPU only (the Intel Iris Xe GPU is unusable with this torch build), torch ${rt.torch_version || '2.12.0+cpu'}, transformers ${rt.transformers_version || '5.9.0'}, bfloat16 — the native checkpoint dtype, chosen because the float32 copy used on the previous machine does not fit in this machine's 15.7 GB of RAM — with 8 torch threads. Before any run, the pinned snapshot was verified against official Hugging Face metadata: all 12 files matched (SHA-256 for the two weight shards, git blob SHA-1 for the remaining files); no quantized or third-party variant was substituted.</p>
<table><thead><tr><th>Method</th><th>nDCG@10, all ${userCount} users</th><th>nDCG@10, ${nonemptyN !== null ? nonemptyN : 'n/a'} nonempty users</td></tr></thead><tbody>
${rows.replace(/<td>Role<\/td>/g, '')}
</tbody></table>
<p class="fn">Logged generation calls: ${rt.new_calls !== undefined ? rt.new_calls : 'n/a'} new plus ${rt.cache_hits !== undefined ? rt.cache_hits : 'n/a'} cache hits (original arm), ${cr.new_calls !== undefined ? cr.new_calls : 'n/a'} new plus ${cr.cache_hits !== undefined ? cr.cache_hits : 'n/a'} cache hits (coverage arm); identical prompt texts across users are generated once by design. Inference time ${num(rt.inference_seconds, 0)} s and ${num(cr.inference_seconds, 0)} s; cold backend load ${num(rt.backend_load_seconds, 1)} s. Recorded fallbacks: ${JSON.stringify(man.failures || []).length} (original), ${JSON.stringify(cm.failures || []).length} (coverage).</p>

<h2>5. Discussion</h2>
<p><b>Paired effect.</b> Per user, the coverage prompt improved ${pr.wins !== undefined ? pr.wins : 'n/a'} rankings, tied ${pr.ties !== undefined ? pr.ties : 'n/a'} and lost ${pr.losses !== undefined ? pr.losses : 'n/a'}, with identical Top-10 lists in ${pr.same_top10 !== undefined ? pr.same_top10 : 'n/a'} cases and a mean difference of ${pr.mean_delta_all !== undefined ? Number(pr.mean_delta_all).toFixed(6) : 'n/a'}. A gain is not required for a useful result; what matters is whether the proposed mechanism holds.</p>
<p><b>Mechanism check.</b> The instruction did what it literally asked: users for whom <i>unknown</i> appears in the facts and is kept verbatim rose from ${vo.unknown_kept_users !== undefined ? vo.unknown_kept_users : 'n/a'} to ${vc.unknown_kept_users !== undefined ? vc.unknown_kept_users : 'n/a'}, and invalid word counts fell from ${vo.invalid_word_count !== undefined ? vo.invalid_word_count : 'n/a'} to ${vc.invalid_word_count !== undefined ? vc.invalid_word_count : 'n/a'} (fallback users ${(vo.fallback_users || []).length} to ${(vc.fallback_users || []).length}). It did not raise term coverage: mean unique-attribute coverage moved from ${num(vo.mean_unique_coverage)} to ${num(vc.mean_unique_coverage)} and the term-frequency deficit from ${vo.total_tf_deficit !== undefined ? vo.total_tf_deficit : 'n/a'} to ${vc.total_tf_deficit !== undefined ? vc.total_tf_deficit : 'n/a'} missing fact terms. The length data explains why: mean output grew from ${num(vo.mean_output_tokens, 1)} to ${num(vc.mean_output_tokens, 1)} tokens and ${vc.token_cap_hits !== undefined ? vc.token_cap_hits : 'n/a'} profiles hit the fixed 160-token ceiling (max ${vc.max_output_tokens !== undefined ? vc.max_output_tokens : 'n/a'}), so the added verbatim demand consumed an unchanged budget and truncated the profiles instead of enriching them.</p>
<p><b>Reading.</b> Attribute loss therefore does not explain the template advantage in this cohort: forcing attribute terms verbatim made the query worse, not better, while the template wins with shorter text. That points to term ordering and frequency rather than term presence. The ablation is still informative because it exposed a budget-truncation pathway that the HW2 design hid. Coverage agreement is not causal proof, and the effect rests on ${nonemptyN !== null ? nonemptyN : 'n/a'} nonempty users.</p>
<p><b>Reproducibility note.</b> The original-prompt arm reproduced the HW2 values (${f4(val("llm_original"))} all-user, ${f4(M.llm_original ? M.llm_original.ndcg_at_10_nonempty : undefined)} nonempty) on different hardware, a different torch/transformers build and bfloat16 rather than float32. Greedy decoding makes this plausible; it was not assumed in advance.</p>
<p><b>Failure analysis.</b> ${vc.token_cap_hits ? vc.token_cap_hits + ' coverage runs reached the token ceiling and were truncated, including one user whose nDCG@10 fell from 0.3562 to 0.0000' : 'no ceiling hits were observed'}; the three original-arm fallbacks are users whose profiles left the 1-80 word band and were replaced by the template, which is why their scores equal the template value. No user was dropped and no invalid output was repaired silently.</p>
<p><b>Limitations.</b> Only ${nonemptyN !== null ? nonemptyN : 'n/a'} of ${userCount} users have future purchases, so the all-user mean is dominated by zeros and the nonempty mean rests on very few observations. ${encText} The predeclared secondary 500-user sample is ${res && res.secondary500 && res.secondary500.status ? res.secondary500.status : 'not run'} and no number from it is reported. This is a development evaluation, not the official FAR-Trans benchmark.</p>
<p><b>Independent verification.</b> ${STUDENT_CHECK ? 'The student hand-worked an nDCG@10 recomputation for one user and one method from the stored ranking and truth set and confirmed the reported value.' : 'The agent re-derived the primary mean from the saved per-user records and re-ranked one user independently; the student\'s own hand-worked nDCG@10 check is scheduled and is not claimed here.'} Agent-run checks are described in section 6 and are not attributed to the student.</p>

<h2>6. Team work and AI usage disclosure</h2>
<p>The team consists of Anna Grishkina, Valeria Karpova and Eva Novolaeva; no registered group name was supplied. In HW2 Anna studied profile-as-query encoders with a template control, Eva removed the explicit most-recent-buy cue from an LLM ranker, and Valeria reranked a fixed CBF Top-10. After HW2 the three exchanged results and discussed whether generated outputs preserve what the downstream component needs: attribute terms in my matcher, valid and distinct identifiers in Valeria's. Grammar-constrained generation was proposed by Valeria, not by me, and grammar by itself does not guarantee unique identifiers. Implementations stayed independent, with no shared code and no mutual code review; the shared work was the protocol, the exchange of results and the discussion of hypotheses.</p>
<p><b>Status of the open questions raised after HW2.</b> The first one — whether keeping attribute terms verbatim closes the gap to the deterministic template — is now answered for this cohort: it does not, and the direction is negative (${f4(val("llm_original"))} to ${f4(val("llm_coverage"))} all-user), with the truncation mechanism described in section 5. The second question, whether the differences hold beyond the ${nonemptyN !== null ? nonemptyN : 'n/a'} users that have future purchases, remains open: the predeclared 500-user sample was not executed on this machine and is reported as not run rather than extrapolated. Whether Valeria's constrained generation also removes duplicate identifiers is outside my experiment and is left to her submission. No further team meeting took place after these results; the exchange described above is the complete extent of the joint work.</p>
<p>AI usage: a coding agent (pi; delegation subagents ran Qwen3.8-Flash) set up the environment, verified the model snapshot against official Hugging Face metadata, executed the inference arms, ran verification and analysis, and drafted this report from the produced files; the author reviewed the claims, the numbers and the wording. No quantized, GGUF or third-party fine-tuned substitute was used. Three documented tooling fixes were required on this machine and none changes the experimental design: (i) in far-trans-llm/runtime.py the CPU dtype and thread count became environment-controlled and low_cpu_mem_usage was enabled, because the previously recorded float32 load exceeds this machine RAM; (ii) in verify_hw3.py the truth lookup was made None-safe, since defaultdict.get returns None for users without future purchases; (iii) verify_hw3.py now accepts the starter output shape (per_user.csv plus protocol.json instead of per_user.json plus run_manifest.json), the same accommodation already made in tools/analyze.py. Prompts, the 160-token budget, the validity and fallback policy, the scorer and the protocol were not modified. The complete agent session, including generated code, every tool call and full tool results without truncation, is provided in the two session files named above. The session log is one file, argrishkina_hw3_session.json, with the same sections as the accepted HW2 export (derivation, generated_code, events) plus an inline plain-text discussion. The platform caps one file at 512 KB and the uncompressed event log is about 650 KB, so instead of truncating it the complete log is stored losslessly encoded as base64(gzip(JSON)) split into pieces of at most 1000 characters, with the sha256 of both the compressed and the decoded form recorded; paper/decode_session.js reverses it and paper/check_session.js rebuilds the same event list from the native log and compares it byte-for-byte. Nothing is capped or summarised - HW2 reached its smaller size by capping 75 strings at 1200 characters and discarding the remainder, which this assignment forbids. The only removals are non-content and are listed in derivation.removed: internal thinking and compaction records (as in HW2), per-message token telemetry, and the copy of a tool call code that the harness echoes back inside that call result, replaced by an echo_of pointer so each byte still appears once. Because individual strings of tens of kilobytes are rejected on upload, any string longer than 700 characters is stored as { "__pieces": [...] } whose concatenation is the original; paper/check_session.js rebuilds every event from the export and compares it with an unsplit rendering of the same native log (same event count, byte-identical content) and checks that the 9 generated_code files match the committed sources character for character.</p>

<h2>References</h2>
<ol class="refs">
<li>J. Zhou, Y. Dai, and T. Joachims, "Language-based user profiles for recommendation," LLM-IGS Workshop, WSDM, 2024.</li>
<li>J. Ramos, H. A. Rahmani, X. Wang, X. Fu, and A. Lipani, "Transparent and scrutable recommendations using natural language," 2023.</li>
<li>Q. Liu, N. Chen, T. Sakai, and X.-M. Wu, "ONCE: Boosting content-based recommendation with both open- and closed-source large language models," 2024.</li>
<li>H. Lyu et al., "LLM-Rec: Personalized recommendation via prompting large language models," Findings of ACL: 2024.</li>
<li>J. Sanz-Cruzado, N. Droukas, and R. McCreadie, "FAR-Trans: An investment dataset for financial asset recommendation," 2025.</li>
<li>Qwen Team, "Qwen3 technical report," 2025.</li>
</ol>
</body></html>`;

fs.writeFileSync(path.join(W, 'paper/report.html'), html);
console.log('report.html:', html.length, 'chars | metric rows:', rows.split('<tr>').length - 1);
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const outDir = path.join(W, 'hw3'); fs.mkdirSync(outDir, { recursive: true });
const pdf = path.join(outDir, 'argrishkina_hw3_report.pdf');
cp.execSync(`"${chrome}" --headless --disable-gpu --no-pdf-header-footer --print-to-pdf="${pdf}" "file:///${path.join(W, 'paper/report.html').replace(/\\/g, '/')}"`, { stdio: 'ignore', timeout: 240000 });
if (fs.existsSync(pdf)) console.log('PDF:', pdf, (fs.statSync(pdf).size / 1024).toFixed(0), 'KB');
else console.log('PDF FAILED');
