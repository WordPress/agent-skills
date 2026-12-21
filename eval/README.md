# Running evaluations

`eval/run-evals.mjs` is a model-backed runner for the scenarios in `eval/scenarios/`. It executes one or more scenarios and writes a shareable Markdown report plus a JSON report, so contributors can run the scenarios relevant to a change and include the results in a pull request.

## What a run does

For each selected scenario the runner:

1. Loads the skills listed in the scenario's `skills` array (`SKILL.md` plus the skill's text reference and script files) and puts them in the system prompt.
2. Sends the scenario's `query` to the answer model.
3. Unless `--no-judge` is passed, sends the answer, the scenario's `expected_behavior`, and its `success_criteria` to a judge model. The judge returns a pass/fail verdict and a short reason for each criterion.
4. Writes `<out>/<timestamp>-<model>.md` and `<out>/<timestamp>-<model>.json`. The default output directory is `eval/reports/`, which is gitignored.

The runner is answer-only. It does not check out a WordPress project, run skill helper scripts, or give the model tools. A scenario that asks the model to run a command tests whether the response gives the right command and guidance, not whether the command executes. Use the report as evidence for review and keep human review in the loop.

## Requirements

- Node.js 20 or newer. There are no dependencies to install.
- An API key for an OpenAI-compatible Chat Completions endpoint.

### API keys and endpoints

| Environment variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | Recommended. Uses `https://openrouter.ai/api/v1` unless `EVAL_BASE_URL` is set. |
| `EVAL_API_KEY` | API key for a custom OpenAI-compatible endpoint. |
| `EVAL_BASE_URL` | Base URL for the API (for example `https://api.openai.com/v1` or a local gateway). |
| `OPENAI_API_KEY` | Used with `https://api.openai.com/v1` when neither `EVAL_API_KEY` nor `OPENROUTER_API_KEY` is set. |
| `EVAL_MODEL` | Default value for `--model`. |
| `EVAL_JUDGE_MODEL` | Default value for `--judge-model`. |
| `EVAL_OUT` | Default value for `--out`. |

Keys are read from the environment only and are never written to reports.

## Usage

```bash
# One scenario (requires a model that supports tool calling)
node eval/run-evals.mjs --scenario=rest-api-add-custom-endpoint --model=openai/gpt-6.3-astra

# Several scenarios, or every scenario that uses a skill
node eval/run-evals.mjs --scenario=rest-api-add-custom-endpoint,skillpack-build-and-install --model=openai/gpt-6.3-astra
node eval/run-evals.mjs --skill=wp-rest-api --model=openai/gpt-6.3-astra

# Separate, cheaper or stronger judge model
node eval/run-evals.mjs --scenario=rest-api-add-custom-endpoint \
  --model=openai/gpt-6.3-astra --judge-model=anthropic/claude-sonnet-5.6

# Build prompts only; no API key or model call needed
node eval/run-evals.mjs --dry-run --scenario=rest-api-add-custom-endpoint

# Answers only, without judge calls
node eval/run-evals.mjs --scenario=rest-api-add-custom-endpoint --model=openai/gpt-6.3-astra --no-judge
```

`--scenario` accepts a scenario slug (file name without `.json`) or a path under `eval/scenarios/`. Both `--scenario` and `--skill` can be repeated.

### Options

| Option | Description |
| --- | --- |
| `--scenario=<slug\|path>` | Run only these scenarios. Repeatable or comma-separated. |
| `--skill=<name>` | Run scenarios that list this skill. Repeatable or comma-separated. Combined with `--scenario` as an intersection. |
| `--model=<id>` | Model that answers each scenario. Required unless `--dry-run` or `EVAL_MODEL` is set. |
| `--judge-model=<id>` | Model that grades answers. Defaults to `EVAL_JUDGE_MODEL`, then the answer model. |
| `--no-judge` | Collect answers only. Reports show "not graded". |
| `--out=<dir>` | Report directory. Defaults to `eval/reports`. |
| `--base-url=<url>` | Override the API base URL for this run. |
| `--dry-run` | Load scenarios and build prompts, printing their sizes. No API calls. |
| `--help` | Show usage. |

## Reports

Each run writes two files:

- **Markdown** - summary table, per-scenario criteria with checkboxes and judge reasons, and the full model response in a collapsible block. Paste the relevant part into a pull request or link the file.
- **JSON** - the same data in machine-readable form: model IDs, the base URL, each scenario's answer and usage, grading verdicts, and summary counts.

The runner exits with code `0` when every selected scenario was answered and graded (or grading was skipped), even if some criteria failed. It exits with code `1` when a scenario could not be answered or graded. Failing criteria are a result, not a runner error.

When reporting results in a pull request, include the model and judge model used. Results are not directly comparable across different models.

## Cost and prompt size

Every graded scenario makes two chat completion requests: one for the answer and one for the judge. The answer prompt contains the full text of the scenario's skills, including reference files and scripts. Prompt sizes vary by scenario; for example, `rest-api-add-custom-endpoint` is about 44 KB, while the largest abilities scenarios are around 230 KB. Start with `--scenario` or `--skill` rather than running all scenarios at once.

## Limitations

- Answers are single-turn text responses. Skills that expect an agent to run scripts or edit files are judged on the commands and code in the response.
- The judge is another model and is not deterministic. A single run is a signal, not proof; rerun or review the response when a verdict matters.
- The runner does not assert that a skill was "used" - the judge grades the response against `success_criteria` and `expected_behavior`.

## Tests

The runner's unit tests use Node's built-in test runner and a stub fetch implementation; they do not call any API.

```bash
node --test eval/run-evals.test.mjs
```
