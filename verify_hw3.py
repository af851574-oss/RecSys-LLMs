"""HW3 agent-performed verification (not student personal verification).

Checks per cohort, everything re-derived from the raw CSVs where possible:
 1. Protocol match: baseline vs profile runs (users, universe, cutoff, labels,
    data hashes, protocol hash), eligible set re-derived from raw files.
 2. Hand-recomputed nDCG@10 for the first nonempty-truth user in cohort order
    (explanation only; never used for cohort selection).
 3. Prompt leakage audit for both prompt variants.
 4. Fresh recomputation of ALL stored Top-10 lists from saved effective
    profiles (and from saved encoder responses, if an encoder run is given).
 5. Stored relevant counts and aggregate means re-checked against raw truth.
 6. Paired diagnostics: coverage vs original wins/ties/losses, same-Top-10,
    fallback and paired-failure cases.

Usage (all paths configurable; no machine-specific defaults):
  python verify_hw3.py --data-dir /path/to/FAR-Trans \
      --baseline outputs/baseline100 --original outputs/original100 \
      --coverage outputs/coverage100 [--encoder outputs/encoder100] \
      [--secondary-baseline ... --secondary-original ... --secondary-coverage ...]
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'far-trans-llm'))
import profile_encoder as pe  # noqa: E402
import encoder as enc  # noqa: E402

CUTOFF = '2021-06-01'
END = '2021-07-01'
failures = []


def check(name, ok, detail=''):
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f" -- {detail}" if detail else ''))
    if not ok:
        failures.append(name)


def rows(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        yield from csv.DictReader(stream)


def rederive(data_dir):
    """Eligibility, history, truth and popularity under the starter's row policy."""
    priced = {r['ISIN'] for r in rows(data_dir / 'close_prices.csv')
              if r['timestamp'][:10] < CUTOFF and float(r['closePrice']) > 0}
    asset_rows = {}
    for row in rows(data_dir / 'asset_information.csv'):
        if row['timestamp'][:10] < CUTOFF and row['ISIN'] in priced:
            previous = asset_rows.get(row['ISIN'])
            if previous is None or row['timestamp'] > previous['timestamp']:
                asset_rows[row['ISIN']] = row
    eligible = sorted(asset_rows)
    truth, hist = defaultdict(set), defaultdict(Counter)
    seen = set()
    for row in rows(data_dir / 'transactions.csv'):
        key = tuple(sorted(row.items()))
        if key in seen or int(row['transactionID']) < 0:
            seen.add(key)
            continue
        seen.add(key)
        if row['transactionType'] != 'Buy' or row['ISIN'] not in asset_rows:
            continue
        if row['timestamp'][:10] < CUTOFF:
            hist[row['customerID']][row['ISIN']] += 1
        elif row['timestamp'][:10] < END:
            truth[row['customerID']].add(row['ISIN'])
    pop = Counter(i for counts in hist.values() for i in counts)
    hashes = {name: hashlib.sha256((data_dir / name).read_bytes()).hexdigest()
              for name in ('transactions.csv', 'asset_information.csv',
                           'customer_information.csv', 'close_prices.csv')}
    return asset_rows, eligible, truth, hist, pop, hashes


def hand_ndcg(ranking, truth_set):
    if not truth_set:
        return 0.0
    gain = sum(1 / math.log2(i + 2) for i, isin in enumerate(ranking[:10])
               if isin in truth_set)
    ideal = sum(1 / math.log2(i + 2) for i in range(min(10, len(truth_set))))
    return gain / ideal


def read_run(directory):
    directory = Path(directory)
    # Portability fix (same issue already patched in tools/analyze.py): the provided
    # starter writes per_user.csv and protocol.json, while the LLM runs write
    # per_user.json and run_manifest.json. Accept both shapes.
    manifest_path = directory / 'run_manifest.json'
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())
    else:
        protocol = json.loads((directory / 'protocol.json').read_text())
        manifest = {'users': protocol['users'], 'cutoff': protocol['cutoff'],
                    'end_exclusive': protocol['end_exclusive'],
                    'data_sha256': protocol['source_sha256'],
                    'derived_from': 'protocol.json (starter emits no run_manifest.json)'}
    per_user_path = directory / 'per_user.json'
    if per_user_path.exists():
        records = json.loads(per_user_path.read_text())
    else:
        with (directory / 'per_user.csv').open(encoding='utf-8', newline='') as stream:
            records = [{'user_id': r['user_id'], 'method': r['method'],
                        'relevant_count': int(r['relevant_count']),
                        'ndcg_at_10': float(r['ndcg_at_10'])}
                       for r in csv.DictReader(stream)]
    metrics = json.loads((directory / 'metrics.json').read_text())
    if 'methods' in metrics and isinstance(metrics['methods'], dict):
        metrics = metrics['methods']
    rankings = defaultdict(dict)
    with (directory / 'predictions.csv').open(encoding='utf-8', newline='') as stream:
        for row in csv.DictReader(stream):
            rankings[row['user_id']].setdefault(row['method'], []).append(
                (int(row['rank']), row['ISIN']))
    for uid in rankings:
        rankings[uid] = {m: [i for _, i in sorted(pairs)]
                         for m, pairs in rankings[uid].items()}
    return manifest, records, metrics, rankings


def read_jsonl(path):
    return [json.loads(line) for line in Path(path).read_text().splitlines() if line.strip()]


def rebuild_encoder_views(encoder_dir, docs):
    """Effective generated view per asset from saved raw responses.

    Assets with identical source text share a prompt (and a cache entry); the
    same greedy response applies to every asset sharing the prompt, so fan out
    per prompt instead of collapsing to one asset. Invalid paraphrases fall
    back to that asset's own source text (encoder.py's policy).
    """
    assets_by_prompt = {}
    for row in read_jsonl(encoder_dir / 'encoder_prompts.jsonl'):
        assets_by_prompt.setdefault(row['prompt'], []).append(row['asset_id'])
    generated = {}
    for record in read_jsonl(encoder_dir / 'generations.jsonl'):
        value = record['response']['text'].strip()
        valid = bool(value) and len(value.split()) <= 40
        for asset in assets_by_prompt[record['prompt']]:
            generated[asset] = value if valid else docs[asset]
    return generated


def verify_cohort(label, raw, baseline_dir, original_dir, coverage_dir, encoder_dir):
    asset_rows, eligible, truth, hist, pop, hashes = raw
    print(f'\n=== Cohort {label} ===')
    base_protocol = json.loads((Path(baseline_dir) / 'protocol.json').read_text())
    runs = {}
    for name, directory in (('original', original_dir), ('coverage', coverage_dir)):
        manifest, records, metrics, rankings = read_run(directory)
        runs[name] = dict(manifest=manifest, records=records, metrics=metrics,
                          rankings=rankings, directory=Path(directory))
        protocol = json.loads((Path(directory) / 'protocol.json').read_text())
        check(f'{label}/{name}: protocol identical to baseline (incl hash)',
              protocol == base_protocol)
        check(f'{label}/{name}: manifest users/universe/cutoff match baseline',
              manifest['users'] == base_protocol['users']
              and manifest['cutoff'] == base_protocol['cutoff'] == CUTOFF
              and manifest['end_exclusive'] == base_protocol['end_exclusive'] == END
              and manifest['data_sha256'] == base_protocol['source_sha256'] == hashes)
    users = base_protocol['users']
    check(f'{label}: eligible re-derived == protocol', eligible == base_protocol['eligible_assets'],
          f'{len(eligible)} assets')
    nonempty = [u for u in users if (truth.get(u) or set()) & set(eligible)]
    print(f'       users={len(users)} nonempty_truth={len(nonempty)}')
    if label == 'primary100':
        check(f'{label}: nonempty truth count is 11 (reference cohort)', len(nonempty) == 11,
              f'got {len(nonempty)}')

    # Baselines and template must be identical across all runs of the cohort.
    base_manifest, base_records, base_metrics, base_rankings = read_run(baseline_dir)
    check(f'{label}: baseline users match', base_manifest['users'] == users)
    for name, run in runs.items():
        for method in ('popularity', 'cbf', 'latest_buy', 'latest_buy_or_sell'):
            same = all(run['rankings'][u][method] == base_rankings[u][method] for u in users)
            check(f'{label}/{name}: {method} rankings == baseline run', same)
        same = all(run['rankings'][u]['template_profile']
                   == runs['original']['rankings'][u]['template_profile'] for u in users)
        check(f'{label}/{name}: template rankings identical across variants', same)

    # Labels and aggregate means re-checked against raw truth.
    all_records = [('baseline', base_records, base_metrics)] + [
        (n, r['records'], r['metrics']) for n, r in runs.items()]
    for name, records, metrics in all_records:
        bad_labels = sum(1 for r in records
                         if r['relevant_count'] != len(truth.get(r['user_id'], set())
                                                       & set(eligible)))
        check(f'{label}/{name}: relevant counts == raw truth', bad_labels == 0,
              f'{bad_labels} mismatches')
        bad_means = []
        for method, metric in metrics.items():
            values = [r['ndcg_at_10'] for r in records if r['method'] == method]
            ne = [r['ndcg_at_10'] for r in records
                  if r['method'] == method and r['relevant_count']]
            if abs(sum(values) / len(values) - metric['ndcg_at_10']) > 1e-12:
                bad_means.append(method)
            if ne and abs(sum(ne) / len(ne) - metric['ndcg_at_10_nonempty']) > 1e-12:
                bad_means.append(method + '/nonempty')
        check(f'{label}/{name}: aggregate means recompute', not bad_means, str(bad_means))

    # Hand-recomputed nDCG@10 for the first nonempty-truth user (explanation only).
    target = nonempty[0]
    relevant = truth[target] & set(eligible)
    print(f'\nHand check on {target}: truth re-derived = {sorted(relevant)}')
    method_sources = [(m, base_rankings) for m in
                      ('popularity', 'cbf', 'latest_buy', 'latest_buy_or_sell')]
    method_sources += [('template_profile', runs['original']['rankings']),
                       ('llm_original', runs['original']['rankings']),
                       ('llm_coverage', runs['coverage']['rankings'])]
    stored_by = {(r['user_id'], r['method']): r for r in
                 base_records + runs['original']['records'] + runs['coverage']['records']}
    for method, rankings in method_sources:
        hand = hand_ndcg(rankings[target][method], relevant)
        stored = stored_by[(target, method)]['ndcg_at_10']
        check(f'{label}: nDCG hand==stored [{method}]', abs(hand - stored) < 1e-12,
              f'hand={hand:.10f} stored={stored:.10f}')

    # Prompt leakage audit for both variants.
    date_re = re.compile(r'\b(20\d{2})-(\d{2})-(\d{2})\b')
    isin_re = re.compile(r'\b[A-Z]{2}[A-Z0-9]{9}\d\b')
    allow = {'category', 'subcategory', 'sector', 'industry', 'market', 'buy_count'}
    for name, run in runs.items():
        prompts = read_jsonl(run['directory'] / 'profile_prompts.jsonl')
        bad_dates = bad_fields = isins = 0
        for row in prompts:
            for y, m, d in date_re.findall(row['prompt']):
                if f'{y}-{m}-{d}' >= CUTOFF:
                    bad_dates += 1
            facts = json.loads(row['prompt'].split('Facts: ', 1)[1])
            if set(facts) != {'purchases'} or any(set(p) != allow for p in facts['purchases']):
                bad_fields += 1
            if isin_re.search(row['prompt'].split('Facts: ', 1)[1]):
                isins += 1
        check(f'{label}/{name}: prompt count = users', len(prompts) == len(users))
        check(f'{label}/{name}: no post-cutoff dates / allowlist only / no ISINs',
              bad_dates == bad_fields == isins == 0,
              f'dates={bad_dates} fields={bad_fields} isins={isins}')

    # Fresh recomputation of ALL profile Top-10 lists from stored effective texts.
    documents = {i: pe.asset_text(asset_rows[i]) for i in eligible}
    vectors, df, n = pe.fit_tfidf(documents)
    for name, run in runs.items():
        method = f'llm_{name}'
        texts = {r['user_id']: r for r in read_jsonl(run['directory'] / 'profile_texts.jsonl')}
        mismatch = []
        for uid in users:
            for key in (method, 'template_profile'):
                fresh, _ = pe.profile_ranking(texts[uid][key], vectors, df, n, pop, eligible)
                if fresh != run['rankings'][uid][key]:
                    mismatch.append((uid, key))
        check(f'{label}/{name}: fresh Top10 == stored for ALL users (both methods)',
              not mismatch, f'{len(mismatch)} mismatches')

    # Encoder reference run: rebuild generated views from saved raw responses.
    if encoder_dir:
        encoder_dir = Path(encoder_dir)
        e_manifest, e_records, e_metrics, e_rankings = read_run(encoder_dir)
        e_protocol = json.loads((encoder_dir / 'protocol.json').read_text())
        check(f'{label}/encoder: protocol users/universe/hashes match baseline',
              e_protocol['users'] == users
              and e_protocol['eligible_assets'] == eligible
              and e_protocol['source_sha256'] == hashes)
        docs = {i: enc.source_text(asset_rows[i]) for i in eligible}
        generated = rebuild_encoder_views(encoder_dir, docs)
        check(f'{label}/encoder: every eligible asset has a saved response',
              set(generated) == set(docs), f'{len(generated)}/{len(docs)}')
        original = enc.tfidf(docs)
        combined = enc.combine_views(original, enc.tfidf(generated))
        contexts = {uid: {'eligible_asset_ids': eligible} for uid in users}
        fresh = enc.predict(contexts, hist, original, combined, pop)
        mismatch = [(uid, m) for uid in users for m in ('original_text_cbf', 'llmrec_encoder')
                    if fresh[uid][m] != e_rankings[uid][m]]
        check(f'{label}/encoder: fresh Top10 == stored for ALL users (both methods)',
              not mismatch, f'{len(mismatch)} mismatches')

    # Paired diagnostics: coverage vs original on identical users.
    orig = {r['user_id']: r for r in runs['original']['records'] if r['method'] == 'llm_original'}
    cov = {r['user_id']: r for r in runs['coverage']['records'] if r['method'] == 'llm_coverage'}
    wins = ties = losses = same_top10 = 0
    for uid in users:
        delta = cov[uid]['ndcg_at_10'] - orig[uid]['ndcg_at_10']
        wins += delta > 1e-12
        losses += delta < -1e-12
        ties += abs(delta) <= 1e-12
        same_top10 += (runs['coverage']['rankings'][uid]['llm_coverage']
                       == runs['original']['rankings'][uid]['llm_original'])
    print(f'       paired coverage-vs-original: wins={wins} ties={ties} losses={losses} '
          f'same_top10={same_top10} (n={len(users)})')
    fallback = {name: {f['user_id'] for f in run['manifest']['failures']}
                for name, run in runs.items()}
    for name, users_failed in fallback.items():
        print(f'       {name} fallback users ({len(users_failed)}): {sorted(users_failed)}')
    paired_failures = sorted(fallback['original'] | fallback['coverage'])
    for uid in paired_failures:
        print(f'       paired-failure {uid}: original={orig[uid]["ndcg_at_10"]:.4f} '
              f'coverage={cov[uid]["ndcg_at_10"]:.4f} '
              f'failed_in={[n for n in fallback if uid in fallback[n]]}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, required=True)
    parser.add_argument('--baseline', required=True)
    parser.add_argument('--original', required=True)
    parser.add_argument('--coverage', required=True)
    parser.add_argument('--encoder')
    parser.add_argument('--secondary-baseline')
    parser.add_argument('--secondary-original')
    parser.add_argument('--secondary-coverage')
    parser.add_argument('--secondary-encoder')
    args = parser.parse_args()
    raw = rederive(args.data_dir)
    verify_cohort('primary100', raw, args.baseline, args.original, args.coverage, args.encoder)
    secondary = (args.secondary_baseline, args.secondary_original, args.secondary_coverage)
    if any(secondary):
        if not all(secondary):
            parser.error('Secondary cohort needs all three run directories')
        verify_cohort('secondary500', raw, *secondary, args.secondary_encoder)
    print('\n' + ('ALL CHECKS PASSED' if not failures else f'FAILED: {failures}'))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()