# HW3 development experiment — frozen before inference

Date: 2026-12-02. Student: Anna Grishkina.
Team members: Anna Grishkina, Valeria Karpova, Eva Novolaeva.
Starting code: HW2 branch of af851574-oss/RecSys-LLMs, experiment b1b5ec8,
branch tip 017a883. This is a continuation of Anna's user-profile Encoder study,
not Valeria's grammar-constrained Ranker experiment.

## Question and single changed factor

Does asking the LLM to preserve the supplied attribute terms verbatim improve
its user-profile TF-IDF query compared with the original HW2 summarization
prompt? The mechanism (attribute loss) is a hypothesis, not a proven cause.

Main method: original HW2 prompt plus exactly this additional instruction:

> Preserve the supplied category, subcategory, sector, industry and market values
> verbatim, including unknown. Prefer these exact attribute terms to synonyms or
> generic descriptions; do not omit an attribute type in order to sound fluent.

Ablation: remove that additional instruction, yielding the original HW2 prompt.
The original instruction's 60-word request, max_new_tokens=160, 1..80-word
acceptance rule, input facts, model, greedy decoding, scorer, ranking tie-break,
and fallback policy stay the same. Infeasible coverage within this budget is
an observed failure to report, not a reason to silently change the budget.
The deterministic template over identical facts is a matched non-LLM control.

## Frozen development protocol

Primary: starter's deterministic first 100 warm users; cutoff 2021-06-01,
30-day future Buy window, repeats allowed, same full eligible asset universe,
empty-truth users retained as zero. Mean nDCG@10 across ALL selected users is
primary; report nonempty mean and its count separately. Display four decimals.
No selecting users by future purchases, scores, or output validity.

Secondary, if compute permits: the deterministic first 500 warm users under the
same selection rule and cutoff, declared now without inspecting their truth.
Both prompt variants and template must be evaluated on the same selected users;
report the <=3 distinct historical assets subgroup and its complement separately.
If the secondary run cannot finish within the compute budget, label it incomplete
or not run; do not substitute a different sample based on results.

Preserve all four provided classical baselines: popularity, cbf, latest_buy,
latest_buy_or_sell. Also run the relevant provided item-side llmrec_encoder with
its original_text_cbf matched control. They are contextual references: their
asset-name inputs/scorer differ from the user-profile comparison, so no causal
claim across those methods. The profile methods use exactly the same capped
(max 20 historical assets) six-field facts. Classic CBF may use full history;
therefore template/original-prompt are the matched controls for our intervention.

Model: Qwen/Qwen3-1.7B, revision
70d244cc86ccca08cf5af4e1e306ecf908b1ad5e; thinking disabled; no sampling;
160 output tokens for both profile prompts. Run all compared HW3 inference on
the same hardware/backend. Record actual torch/transformers versions and dtype.
New runs are not exact reproductions of HW2's Windows CPU environment.

## Required evidence

- Fresh model inference; save raw prompts, raw responses, effective profiles,
  fallback reasons, generated token counts, and rankings/per-user scores.
- Save source CSV hashes, full user ids, eligible ids, policies and protocol hashes.
- Report preparation, model load, inference, scoring separately; distinguish
  fresh calls from cache hits and recommendation generation from training (none).
- Analyze original attribute-term coverage, corpus-vocabulary term frequencies,
  truncation/token-cap hits, unknown handling, invalid/repair/fallback counts,
  same-ranking cases and per-user wins/ties/losses. Coverage correlation alone
  is not proof of causality. Keep fallback users in primary metrics.
- Compare valid-paired users only as a labelled secondary diagnostic; do not
  replace the full-cohort estimate with it.
- Show a small nDCG@10 calculation re-derived from raw transactions and saved
  predictions; distinguish AI-performed verification from student verification.
- Keep an executable test for the changed prompt and measured coverage logic.
- Freeze results before writing the conclusion; no score-driven prompt tuning.

## Team discussion facts (provided by the student)

In HW2 Anna studied user-profile queries with a deterministic-template control;
Eva removed the explicit most-recent-buy cue in an LLM ranker; Valeria reranked
a fixed CBF Top-10. They exchanged results and discussed next experiments.
Their common concern was loss of downstream information: attribute terms in
Anna's profiles, invalid/duplicated codes in Valeria's outputs. Valeria proposed
grammar-constrained generation. Implementations stay independent, no shared code
or mutual code review. Open issues include whether constraints enforcing
uniqueness reduce fallbacks, and whether results hold beyond 11 labelled users.
Do not claim grammar alone guarantees uniqueness. Anna's coverage follow-up was
already named in her HW2 Discussion; do not attribute Valeria's proposal to Anna.
No registered team name was supplied; use member names, not 'Individual'.

## Delivery boundary

PDF <=5 pages excluding references, individual paper-style draft with team
Discussion, personal contribution, actual verification, honest AI disclosure,
repository and experiment commit. AI export must retain generated code, all tool
calls and tool results (no capped/truncated evidence). Raw native logs stay
unchanged and outside the public Git repository. The final official benchmark
is separate and not used for development; RAG and fine-tuning are not required.
