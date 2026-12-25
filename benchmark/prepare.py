"""Prepare the exact PhenotypeLibrary release consumed by Pythia and ATLAS."""
import csv
import hashlib
import json
from pathlib import Path
import subprocess
import sys

PIN = '40106e4e2892d883c208b9df10ad56711da3e21d'
CACHE = Path(__file__).parent / 'cache'


def classify(expr):
    primary = expr['PrimaryCriteria']
    domains = sorted({k for c in primary['CriteriaList'] for k in c})
    if not domains:
        raise ValueError('Definition has no entry domain')
    rules = len(expr['InclusionRules'])
    tags = []
    for k in ('AdditionalCriteria', 'CensoringCriteria', 'CensorWindow'):
        if expr.get(k) and any(expr[k]):
            tags.append(k)
    if any(primary.get('ObservationWindow', {}).values()):
        tags.append('observation-window')
    if any(i.get('isExcluded') for cs in expr['ConceptSets'] for i in cs['expression']['items']):
        tags.append('excluded-concepts')
    if len(domains) > 1:
        tags.append('multi-domain')
    depth = 0

    def walk(obj, level=0):
        nonlocal depth
        if isinstance(obj, dict):
            if 'StartWindow' in obj or 'EndWindow' in obj:
                level += 1
                depth = max(depth, level)
            for v in obj.values():
                walk(v, level)
        elif isinstance(obj, list):
            for v in obj:
                walk(v, level)
    walk(expr)
    if depth:
        tags.append('temporal')
    if depth > 1:
        tags.append('nested')
    size = sum(len(c['expression']['items']) for c in expr['ConceptSets'])
    tier = 'complex' if rules > 1 or depth > 1 or size > 100 or expr['CensoringCriteria'] else (
        'intermediate' if rules or tags else 'simple')
    return dict(domains=domains, rules=rules, concepts=size, tags=tags, tier=tier,
                exit=next(iter(expr.get('EndStrategy') or {}), 'observation-end'))


def main():
    CACHE.mkdir(exist_ok=True)
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else CACHE / 'library'
    if len(sys.argv) == 1 and not root.exists():
        subprocess.run(['git', 'clone', '--depth=1', '--branch=v3.37.0',
                        'https://github.com/OHDSI/PhenotypeLibrary.git', str(root)], check=True)
    git = ['git', '-C', str(root)]
    if subprocess.check_output(git + ['rev-parse', 'HEAD'], text=True).strip() != PIN:
        raise ValueError('Expected PhenotypeLibrary v3.37.0 at ' + PIN)
    if subprocess.check_output(git + ['status', '--porcelain', '--', 'inst']):
        raise ValueError('Modified phenotype checkout')
    with (root / 'inst/Cohorts.csv').open(encoding='utf-8-sig') as f:
        metadata = list(csv.DictReader(f))
    ids = {int(row['cohortId']) for row in metadata}
    files = {int(p.stem): p for p in (root / 'inst/cohorts').glob('*.json')}
    if len(metadata) != 1104 or len(ids) != 1104 or ids != files.keys():
        raise ValueError('Incomplete or duplicated cohort set')
    cases = []
    for row in metadata:
        cid = int(row['cohortId'])
        data = files[cid].read_bytes()
        expr = json.loads(data)
        cases.append(dict(id=cid, name=row['cohortNameFormatted'] or row['cohortName'],
                          description=row['logicDescription'], status=row['status'] or 'Unspecified',
                          sha256=hashlib.sha256(data).hexdigest(), **classify(expr)))
        (CACHE / f'{cid}.json').write_bytes(data)
    (CACHE / 'manifest.json').write_text(json.dumps(dict(pin=PIN, cases=cases), indent=2))
    print('Verified', len(cases), 'definitions at', PIN)


if __name__ == '__main__':
    main()
