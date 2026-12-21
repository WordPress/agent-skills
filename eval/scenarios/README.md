# Eval scenarios

- All scenarios are JSON files only (no markdown counterparts).
- Each file defines: name, skills, query, expected_behavior, and success_criteria.
- Add new scenarios as `<slug>.json` in this directory.
- Run one or more scenarios with `node eval/run-evals.mjs --scenario=<slug> --model=<model-id>` (see `eval/README.md`).
