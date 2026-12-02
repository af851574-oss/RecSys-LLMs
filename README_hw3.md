# HW3: verbatim-attribute coverage prompt (development experiment)

Continuation of the HW2 user-profile encoder study (`profile_encoder.py`).
Single changed factor: the original HW2 profile prompt plus one instruction
asking the model to preserve the supplied attribute values verbatim
(`COVERAGE_INSTRUCTION` in `far-trans-llm/profile_encoder.py`). The ablation is
the original prompt; a deterministic template over identical facts is the
matched non-LLM control. Frozen design: `HW3_PLAN.md`.

- Model: `Qwen/Qwen3-1.7B`, revision `70d244cc86ccca08cf5af4e1e306ecf908b1ad5e`,
  greedy, thinking disabled, `max_new_tokens=160`, 1–80-word validity,
  fallback to the template on invalid output (`--on-invalid fallback`).
- Protocol: starter defaults — deterministic first 100 warm users (secondary:
  first 500), cutoff 2021-06-01 exclusive, 30-day Buy window, repeats allowed,
  full eligible universe, empty truth kept as zero. No ranker/candidate list.
- The provided item-side `encoder.py` (`llmrec_encoder` vs `original_text_cbf`)
  is run as a separate contextual reference; its inputs include asset names,
  so it is not a same-input comparison to the user-side methods.

## Dependencies

Python 3.13 (3.12+ compatible), `torch==2.15.0`, `transformers==4.57.6`
(CPU float32, four torch threads; any hardware-compatible torch wheel works).
Tests, help and `--prepare-only` need only the standard library.

## Reproduction

Replace `/path/to/FAR-Trans` with the extracted dataset directory
(the zip from https://researchdata.gla.ac.uk/1658/1/FAR-Trans.zip,
SHA256 `d0d6cfe027732bab45fdcf9af80eff4fefddc789aedae9bdce0d3d6cfd05cfb6`).
Choose your own output root; run outputs are not committed.

```bash
# 1. Four provided baselines (no model needed).
python far-trans/starter.py run --data-dir /path/to/FAR-Trans \
    --output-dir outputs/baseline100

# 2. User-side prompt comparison (first model load needs --allow-download).
cd far-trans-llm
python profile_encoder.py --data-dir /path/to/FAR-Trans \
    --output-dir outputs/original100 --prompt-variant original \
    --model Qwen/Qwen3-1.7B --revision 70d244cc86ccca08cf5af4e1e306ecf908b1ad5e \
    --device cpu --on-invalid fallback --allow-download
python profile_encoder.py --data-dir /path/to/FAR-Trans \
    --output-dir outputs/coverage100 --prompt-variant coverage \
    --model Qwen/Qwen3-1.7B --revision 70d244cc86ccca08cf5af4e1e306ecf908b1ad5e \
    --device cpu --on-invalid fallback

# 3. Provided item-side reference (separate inputs; matched control inside).
python encoder.py --data-dir /path/to/FAR-Trans \
    --output-dir outputs/encoder100 \
    --model Qwen/Qwen3-1.7B --revision 70d244cc86ccca08cf5af4e1e306ecf908b1ad5e \
    --device cpu --on-invalid fallback

# Secondary 500-user cohort: same commands with --max-users 500 and fresh
# output directories (baseline500/original500/coverage500).

# 4. Tests.
cd far-trans && python -m unittest test_starter
cd ../far-trans-llm && python -m unittest discover -s . -p 'test_*.py'

# 5. Agent-performed verification (protocol match, hand nDCG, fresh Top-10
#    recomputation for all users, leakage audit, paired diagnostics).
cd .. && python verify_hw3.py --data-dir /path/to/FAR-Trans \
    --baseline outputs/baseline100 --original outputs/original100 \
    --coverage outputs/coverage100 --encoder outputs/encoder100
```

Each profile run writes `protocol.json` (hash mirrors the starter's protocol
fields), `profile_prompts.jsonl`, `generations.jsonl` (raw responses, tokens,
cache hits), `profile_texts.jsonl` (effective profiles), `profile_failures.jsonl`,
`predictions.csv`, `per_user.json`, `metrics.json`, `run_manifest.json`.
Training time: not applicable (no fine-tuning). These are development results
on the teaching split, not official benchmark scores.

## Current status and limitations

- Completed and validated without a model: the four classical baselines on the
  primary 100-user cohort (popularity 0.0286/0.2599, cbf 0.0201/0.1827,
  latest_buy 0.0277/0.2520, latest_buy_or_sell 0.0271/0.2464, all/nonempty
  nDCG@10; 11 nonempty-truth users), both prompt preparations, protocol-hash
  matching, leakage audit, and all unit tests (58 starter + 37 package).
- LLM inference is NOT yet run: the pinned model's bytes are unreachable on the
  experiment network. Once a verified local snapshot is supplied, gate it with
  the SHA256 import check and run the commands above; the local snapshot hash
  (not the intended HF revision) is then the model version of record. See the
  external runbook and provenance notes in the experiment work directory.
- Secondary 500-user cohort: predeclared, not run; it will be labelled honestly
  if compute does not permit.
- Attribute coverage is measured word-level under the matcher's tokenizer (no
  stemming): it does not prove verbatim phrases, and coverage correlation is
  not claimed as causation.
- Hardware/backend differs from HW2 (CPU float32 here); no exact HW2
  score-equivalence is claimed.