# Phenotype benchmark

From the repository root with Node 24 and Python 3, run
`python3 benchmark/prepare.py` and `node --test benchmark/*.test.mjs`.
Pass an existing clean PhenotypeLibrary checkout as the first argument to
avoid downloading. The ignored cache contains v3.37.0 expressions and a
manifest with content hashes, clinical domains, review status, exit strategy,
temporal depth tags, rule counts and concept counts.

Complexity is a sampling heuristic. Multiple rules, nested temporal criteria,
censoring or over 100 concept items qualify as complex. Other tagged or
single-rule designs are intermediate. All others are simple. Use all statuses
for software fidelity. Only Accepted denotes library acceptance.
