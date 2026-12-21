#!/usr/bin/env node
/**
 * Model-backed eval runner for WordPress Agent Skills.
 *
 * For each scenario under eval/scenarios/*.json:
 *   1. Loads the skills listed by the scenario and injects their files as reference documentation.
 *   2. Sends the scenario query to a model (OpenRouter by default, or any OpenAI-compatible endpoint).
 *   3. Optionally sends the answer and the scenario's success_criteria to a judge model.
 *   4. Writes a Markdown report and a JSON report under eval/reports/.
 *
 * This runner is answer-only: it does not check out a WordPress project or execute skill scripts.
 * It evaluates the guidance the model gives when the skill documentation is available to it.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const SCENARIO_DIR = path.join(REPO_ROOT, "eval", "scenarios");
const SKILLS_DIR = path.join(REPO_ROOT, "skills");
const DEFAULT_OUT_DIR = path.join("eval", "reports");
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const OPENAI_BASE_URL = "https://api.openai.com/v1";
const TEXT_EXTENSIONS = new Set([".md", ".txt", ".json", ".mjs", ".js", ".sh", ".php", ".css", ".html"]);

export function usage() {
  return [
    "Usage:",
    "  node eval/run-evals.mjs --model=<model-id> [options]",
    "",
    "Options:",
    "  --scenario=<slug|path>   Run only these scenarios (repeatable or comma-separated).",
    "  --skill=<name>           Run scenarios that list this skill (repeatable or comma-separated).",
    "  --model=<id>             Model that answers the scenario (or set EVAL_MODEL).",
    "  --judge-model=<id>       Model that grades the answer (defaults to --model, or EVAL_JUDGE_MODEL).",
    "  --no-judge               Skip grading and only collect the model's answers.",
    "  --out=<dir>              Report directory (default: eval/reports).",
    "  --base-url=<url>         OpenAI-compatible API base URL (overrides EVAL_BASE_URL).",
    "  --dry-run                Load scenarios and build prompts without calling an API.",
    "  --help                   Show this help.",
    "",
    "Environment:",
    "  OPENROUTER_API_KEY       Used with https://openrouter.ai/api/v1 by default.",
    "  EVAL_API_KEY             API key for a custom OpenAI-compatible endpoint.",
    "  EVAL_BASE_URL            Base URL for the OpenAI-compatible endpoint (e.g. https://api.openai.com/v1).",
    "                           OPENAI_API_KEY is also accepted when using the OpenAI endpoint.",
    "  EVAL_MODEL               Default value for --model.",
    "  EVAL_JUDGE_MODEL         Default value for --judge-model.",
    "",
    "Reports are written to <out>/<timestamp>-<model>.md and .json.",
    "",
  ].join("\n");
}

export function parseArgs(argv) {
  const args = {
    scenarios: [],
    skills: [],
    model: "",
    judgeModel: "",
    out: "",
    baseUrl: "",
    dryRun: false,
    noJudge: false,
    help: false,
  };
  const valueFlags = new Set(["scenario", "skill", "model", "judge-model", "out", "base-url"]);

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (raw === "-h" || raw === "--help") {
      args.help = true;
      continue;
    }
    if (!raw.startsWith("--")) throw new Error(`Unexpected argument: ${raw}`);
    if (raw === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    if (raw === "--no-judge") {
      args.noJudge = true;
      continue;
    }

    const eq = raw.indexOf("=");
    let key = eq === -1 ? raw.slice(2) : raw.slice(2, eq);
    let value = eq === -1 ? undefined : raw.slice(eq + 1);
    if (!valueFlags.has(key)) throw new Error(`Unknown option: --${key}`);
    if (value === undefined) {
      i += 1;
      value = argv[i];
      if (value === undefined) throw new Error(`Missing value for --${key}`);
    }
    if (value === "") throw new Error(`Empty value for --${key}`);

    switch (key) {
      case "scenario":
        args.scenarios.push(...value.split(",").map((v) => v.trim()).filter(Boolean));
        break;
      case "skill":
        args.skills.push(...value.split(",").map((v) => v.trim()).filter(Boolean));
        break;
      case "model":
        args.model = value;
        break;
      case "judge-model":
        args.judgeModel = value;
        break;
      case "out":
        args.out = value;
        break;
      case "base-url":
        args.baseUrl = value;
        break;
      default:
        throw new Error(`Unknown option: --${key}`);
    }
  }
  return args;
}

export function validateScenario(data, label = "scenario") {
  const fail = (message) => {
    throw new Error(`Invalid scenario ${label}: ${message}`);
  };
  if (!data || typeof data !== "object" || Array.isArray(data)) fail("expected a JSON object");
  if (typeof data.name !== "string" || !data.name.trim()) fail("missing or empty 'name'");
  if (!Array.isArray(data.skills)) fail("'skills' must be an array (it may be empty for repo-level scenarios)");
  for (const skill of data.skills) {
    if (typeof skill !== "string" || !skill.trim()) fail("every entry in 'skills' must be a non-empty string");
  }
  if (typeof data.query !== "string" || !data.query.trim()) fail("missing or empty 'query'");
  for (const field of ["expected_behavior", "success_criteria"]) {
    if (!Array.isArray(data[field])) fail(`'${field}' must be an array`);
    for (const item of data[field]) {
      if (typeof item !== "string") fail(`every entry in '${field}' must be a string`);
    }
  }
  return {
    name: data.name.trim(),
    skills: data.skills.map((s) => s.trim()),
    query: data.query.trim(),
    expected_behavior: data.expected_behavior.map((s) => s.trim()),
    success_criteria: data.success_criteria.map((s) => s.trim()),
  };
}

export function loadScenarios(repoRoot = REPO_ROOT) {
  const dir = path.join(repoRoot, "eval", "scenarios");
  if (!fs.existsSync(dir)) throw new Error(`Scenario directory not found: ${dir}`);
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();

  return files.map((name) => {
    const absPath = path.join(dir, name);
    let data;
    try {
      data = JSON.parse(fs.readFileSync(absPath, "utf8"));
    } catch (error) {
      throw new Error(`Could not parse ${path.relative(repoRoot, absPath)}: ${error.message}`);
    }
    const scenario = validateScenario(data, path.relative(repoRoot, absPath));
    return {
      ...scenario,
      slug: name.replace(/\.json$/i, ""),
      file: path.relative(repoRoot, absPath).replace(/\\/g, "/"),
      absPath,
    };
  });
}

function isTextSkillFile(fileName) {
  if (fileName === "SKILL.md") return true;
  return TEXT_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

function walkFiles(dir, baseDir, out) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, baseDir, out);
    } else if (entry.isFile() && isTextSkillFile(entry.name)) {
      out.push({ path: path.relative(baseDir, full).replace(/\\/g, "/"), content: fs.readFileSync(full, "utf8") });
    }
  }
}

export function loadSkillBundle(repoRoot, skillName) {
  if (typeof skillName !== "string" || !skillName || skillName.includes("..") || path.isAbsolute(skillName)) {
    throw new Error(`Invalid skill name: ${skillName}`);
  }
  const skillsRoot = path.resolve(repoRoot, "skills");
  const skillDir = path.resolve(skillsRoot, skillName);
  if (!skillDir.startsWith(skillsRoot + path.sep)) throw new Error(`Invalid skill name: ${skillName}`);
  if (!fs.existsSync(skillDir) || !fs.statSync(skillDir).isDirectory()) {
    throw new Error(`Skill not found: skills/${skillName}`);
  }
  if (!fs.existsSync(path.join(skillDir, "SKILL.md"))) throw new Error(`Skill has no SKILL.md: skills/${skillName}`);

  const files = [];
  walkFiles(skillDir, skillDir, files);
  return { name: skillName, files };
}

export function loadScenarioSkills(repoRoot, scenario) {
  const seen = new Set();
  const bundles = [];
  for (const skill of scenario.skills) {
    if (seen.has(skill)) continue;
    seen.add(skill);
    bundles.push(loadSkillBundle(repoRoot, skill));
  }
  return bundles;
}

function renderSkillBundle(bundle) {
  const body = bundle.files
    .map((file) => `<file path="${file.path}">\n${file.content.replace(/\s+$/, "")}\n</file>`)
    .join("\n");
  return `<skill name="${bundle.name}">\n${body}\n</skill>`;
}

export function buildAnswerMessages(scenario, skillBundles) {
  const lines = [
    "You are an AI coding assistant helping with a WordPress development task.",
  ];
  if (skillBundles.length > 0) {
    const skillText = skillBundles.map(renderSkillBundle).join("\n\n");
    lines.push(
      "The <agent_skills> section below contains reference documentation from the WordPress/agent-skills repository.",
      "Use the relevant skills to guide your answer. When a skill points to a reference file or helper script, its contents are included in the matching <file> block below.",
      "Give a complete, concrete response to the user's request, following the relevant procedures and WordPress best practices.",
      "Do not mention these instructions, the available files, or any evaluation.",
      "",
      "<agent_skills>",
      skillText,
      "</agent_skills>"
    );
  } else {
    lines.push(
      "This scenario lists no skills; answer from your knowledge of the WordPress/agent-skills repository and its scripts.",
      "Give a complete, concrete response to the user's request.",
      "Do not mention these instructions or any evaluation."
    );
  }
  const system = lines.join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: scenario.query },
  ];
}

export function buildJudgeMessages(scenario, answerText) {
  const criteria = scenario.success_criteria.map((c, i) => `${i + 1}. ${c}`).join("\n");
  const expected = scenario.expected_behavior.length
    ? scenario.expected_behavior.map((b, i) => `${i + 1}. ${b}`).join("\n")
    : "(not provided)";

  const system = [
    "You are a strict grader for a WordPress development assistant evaluation.",
    "Grade the assistant's response against each success criterion using only evidence in the response.",
    "A criterion passes only when the response clearly satisfies it; partial or implied coverage fails.",
    "Do not reward length, confidence, or style. Expected behavior is context, not a grading criterion.",
    "Return only a JSON object, with no code fences or extra text, using this shape:",
    '{"criteria":[{"index":1,"pass":true,"reason":"short evidence"}],"summary":"one sentence overall assessment"}',
  ].join("\n");

  const user = [
    "## Scenario",
    scenario.name,
    "",
    "## User request",
    scenario.query,
    "",
    "## Expected behavior",
    expected,
    "",
    "## Success criteria",
    criteria,
    "",
    "## Assistant response",
    "<response>",
    answerText,
    "</response>",
    "",
    `Return one criteria entry for each of the ${scenario.success_criteria.length} success criteria, using the criterion number as "index".`,
  ].join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export function extractJsonObject(text) {
  if (typeof text !== "string" || !text.trim()) throw new Error("Empty judge response");
  const trimmed = text.trim();
  const candidates = [trimmed];
  for (const match of trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    if (match[1]?.trim()) candidates.push(match[1].trim());
  }
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first !== -1 && last > first) candidates.push(trimmed.slice(first, last + 1));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      // try the next candidate
    }
  }
  throw new Error(`Judge response did not contain a valid JSON object: ${trimmed.slice(0, 200)}`);
}

export function parseGrading(text, successCriteria) {
  const parsed = extractJsonObject(text);
  const list = Array.isArray(parsed.criteria) ? parsed.criteria : [];
  const hasIndex = list.some((entry) => Number.isInteger(Number(entry?.index)));
  const criteria = successCriteria.map((criterion, i) => {
    const item = hasIndex
      ? list.find((entry) => Number(entry?.index) === i + 1) ?? {}
      : list[i] ?? {};
    const reason = typeof item.reason === "string" && item.reason.trim() ? item.reason.trim() : "No reason provided.";
    return { criterion, pass: item.pass === true, reason };
  });
  const passed = criteria.filter((c) => c.pass).length;
  return {
    criteria,
    passed,
    total: criteria.length,
    allPassed: criteria.length > 0 && passed === criteria.length,
    summary: typeof parsed.summary === "string" ? parsed.summary.trim() : "",
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callChatCompletion({
  baseUrl,
  apiKey,
  model,
  messages,
  temperature = 0,
  fetchImpl = fetch,
  timeoutMs = 180000,
  maxRetries = 2,
  onRetry = () => {},
}) {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const body = JSON.stringify({ model, messages, temperature });
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
    "X-Title": "WordPress Agent Skills eval runner",
  };

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { method: "POST", headers, body, signal: controller.signal });
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 500);
        const error = new Error(`API request failed (${response.status}): ${detail}`);
        error.status = response.status;
        throw error;
      }
      const data = await response.json();
      if (data?.error) throw new Error(`API error: ${data.error.message || JSON.stringify(data.error)}`);
      let text = data?.choices?.[0]?.message?.content;
      if (Array.isArray(text)) {
        text = text
          .map((part) => (typeof part === "string" ? part : part?.text ?? ""))
          .join("");
      }
      if (typeof text !== "string" || !text.trim()) throw new Error("API returned no text content");
      return { text: text.trim(), usage: data.usage ?? null, responseId: data.id ?? null };
    } catch (error) {
      lastError = error;
      const retryable = error.name === "AbortError" || error.status === 429 || (error.status >= 500 && error.status < 600);
      const networkError = error.status === undefined && error.name !== "AbortError" && !/^API /.test(error.message);
      if (attempt < maxRetries && (retryable || networkError)) {
        onRetry(attempt + 1, error);
        await sleep(1000 * (attempt + 1));
        continue;
      }
      if (error.name === "AbortError") throw new Error(`API request timed out after ${timeoutMs}ms`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

export function resolveApiConfig(args, env = process.env) {
  const apiKey = env.EVAL_API_KEY || env.OPENROUTER_API_KEY || env.OPENAI_API_KEY || "";
  const baseUrl =
    args.baseUrl ||
    env.EVAL_BASE_URL ||
    (env.OPENAI_API_KEY && !env.OPENROUTER_API_KEY && !env.EVAL_API_KEY ? OPENAI_BASE_URL : OPENROUTER_BASE_URL);
  return { apiKey, baseUrl: baseUrl.replace(/\/+$/, "") };
}

export function selectScenarios(scenarios, { requestedScenarios = [], requestedSkills = [] } = {}, repoRoot = REPO_ROOT) {
  let selected = scenarios;

  if (requestedScenarios.length) {
    const chosen = new Set();
    for (const raw of requestedScenarios) {
      const normalized = raw.replace(/\\/g, "/");
      const abs = path.resolve(repoRoot, raw);
      const matches = scenarios.filter(
        (s) => s.slug === raw || s.file === normalized || s.absPath === abs || s.slug === path.basename(raw, ".json")
      );
      if (!matches.length) throw new Error(`Unknown scenario: ${raw}. Run with --dry-run to list available scenarios.`);
      for (const match of matches) chosen.add(match);
    }
    selected = selected.filter((s) => chosen.has(s));
  }

  if (requestedSkills.length) {
    const wanted = new Set(requestedSkills);
    selected = selected.filter((s) => s.skills.some((skill) => wanted.has(skill)));
    if (!selected.length) throw new Error(`No scenarios include skill(s): ${requestedSkills.join(", ")}`);
  }

  if (!selected.length) throw new Error("No scenarios selected.");
  return selected;
}

export function summarizeResults(results) {
  let graded = 0;
  let passedScenarios = 0;
  let criteriaPassed = 0;
  let criteriaTotal = 0;
  let errors = 0;
  for (const result of results) {
    if (result.error || result.gradingError) errors += 1;
    if (result.grading) {
      graded += 1;
      criteriaPassed += result.grading.passed;
      criteriaTotal += result.grading.total;
      if (result.grading.allPassed) passedScenarios += 1;
    }
  }
  return { scenarios: results.length, graded, passedScenarios, criteriaPassed, criteriaTotal, errors };
}

function slugifyModel(model) {
  return String(model).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "model";
}

function answerPreviewLines(result) {
  if (result.error) return [`**Error:** ${result.error}`, ""];
  return [];
}

export function renderMarkdownReport(report) {
  const lines = [];
  lines.push("# WordPress Agent Skills eval report", "");
  lines.push(`- Generated: ${report.generatedAt}`);
  lines.push(`- Model: \`${report.model}\``);
  lines.push(`- Judge model: ${report.judgeModel ? `\`${report.judgeModel}\`` : "none (grading skipped)"}`);
  lines.push(`- API base URL: ${report.baseUrl}`);
  lines.push(
    `- Scenarios: ${report.summary.scenarios} run, ${report.summary.graded} graded, ${report.summary.criteriaPassed}/${report.summary.criteriaTotal} criteria passed, ${report.summary.errors} error(s)`
  );
  lines.push(
    "",
    "| Scenario | Skills | Criteria passed | Result |",
    "| --- | --- | --- | --- |"
  );
  for (const result of report.results) {
    const skills = result.skills.map((skill) => `\`${skill}\``).join(", ");
    const score = result.grading ? `${result.grading.passed}/${result.grading.total}` : "n/a";
    const outcome = result.error || result.gradingError ? "error" : result.grading ? (result.grading.allPassed ? "PASS" : "FAIL") : "not graded";
    lines.push(`| ${result.name.replace(/\|/g, "\\|")} | ${skills} | ${score} | ${outcome} |`);
  }
  lines.push("");

  for (const result of report.results) {
    lines.push(`## ${result.name}`, "");
    lines.push(`\`${result.slug}\` - Skills: ${result.skills.map((skill) => `\`${skill}\``).join(", ")}`);
    lines.push("", `**Query:** ${result.query}`, "");
    for (const line of answerPreviewLines(result)) lines.push(line);

    if (result.grading) {
      lines.push(`**Criteria passed:** ${result.grading.passed}/${result.grading.total}`, "");
      for (const item of result.grading.criteria) {
        lines.push(`- [${item.pass ? "x" : " "}] ${item.criterion}${item.reason ? ` - ${item.reason}` : ""}`);
      }
      lines.push("");
      if (result.grading.summary) lines.push(`**Judge summary:** ${result.grading.summary}`, "");
    } else if (result.gradingError) {
      lines.push(`**Grading error:** ${result.gradingError}`, "");
    } else if (!result.error) {
      lines.push("Not graded (no judge model or no success criteria).", "");
    }

    if (result.answer) {
      lines.push("<details>", "<summary>Model response</summary>", "", "````markdown", result.answer, "````", "", "</details>", "");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

function writeReportFiles(repoRoot, outArg, report) {
  const outDir = path.resolve(repoRoot, outArg || DEFAULT_OUT_DIR);
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = report.generatedAt.replace(/[:.]/g, "-");
  const base = `${stamp}-${slugifyModel(report.model)}`;
  const markdownPath = path.join(outDir, `${base}.md`);
  const jsonPath = path.join(outDir, `${base}.json`);
  fs.writeFileSync(markdownPath, renderMarkdownReport(report), "utf8");
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return { markdownPath, jsonPath };
}

export async function runCli(argv, deps = {}) {
  const args = parseArgs(argv);
  if (args.help) {
    deps.stdout?.write(usage());
    return 0;
  }
  const env = deps.env || process.env;
  const repoRoot = deps.repoRoot || REPO_ROOT;
  const fetchImpl = deps.fetchImpl || fetch;
  const write = deps.log || ((line) => process.stdout.write(`${line}\n`));
  const writeErr = deps.error || ((line) => process.stderr.write(`${line}\n`));

  const allScenarios = loadScenarios(repoRoot);
  const scenarios = selectScenarios(
    allScenarios,
    { requestedScenarios: args.scenarios, requestedSkills: args.skills },
    repoRoot
  );

  if (args.dryRun) {
    for (const scenario of scenarios) {
      const skills = loadScenarioSkills(repoRoot, scenario);
      const messages = buildAnswerMessages(scenario, skills);
      const bytes = messages.reduce((total, message) => total + Buffer.byteLength(message.content, "utf8"), 0);
      write(`[dry-run] ${scenario.slug}: skills=${scenario.skills.join(",")} prompt=${bytes} bytes query=${scenario.query.length} chars`);
    }
    write(`Dry run: ${scenarios.length} scenario(s) ready; no API calls made.`);
    return 0;
  }

  const model = args.model || env.EVAL_MODEL;
  if (!model) throw new Error("Missing model. Pass --model=<id> or set EVAL_MODEL.");
  const judgeModel = args.noJudge ? null : args.judgeModel || env.EVAL_JUDGE_MODEL || model;
  const { apiKey, baseUrl } = resolveApiConfig(args, env);
  if (!apiKey) {
    throw new Error("Missing API key. Set OPENROUTER_API_KEY, or EVAL_API_KEY together with EVAL_BASE_URL.");
  }

  const results = [];
  for (const scenario of scenarios) {
    const result = {
      slug: scenario.slug,
      file: scenario.file,
      name: scenario.name,
      skills: scenario.skills,
      query: scenario.query,
      model,
      answer: "",
      usage: null,
      error: null,
      grading: null,
      gradingError: null,
      judgeModel,
    };
    write(`Running ${scenario.slug} (${scenario.skills.join(", ")})...`);
    try {
      const skills = loadScenarioSkills(repoRoot, scenario);
      const answerMessages = buildAnswerMessages(scenario, skills);
      const answer = await callChatCompletion({
        baseUrl,
        apiKey,
        model,
        messages: answerMessages,
        fetchImpl,
        onRetry: (attempt, error) => writeErr(`  Answer request retry ${attempt}: ${error.message}`),
      });
      result.answer = answer.text;
      result.usage = answer.usage;

      if (judgeModel && scenario.success_criteria.length > 0) {
        try {
          const judgeMessages = buildJudgeMessages(scenario, answer.text);
          const judged = await callChatCompletion({
            baseUrl,
            apiKey,
            model: judgeModel,
            messages: judgeMessages,
            fetchImpl,
            onRetry: (attempt, error) => writeErr(`  Judge request retry ${attempt}: ${error.message}`),
          });
          result.grading = parseGrading(judged.text, scenario.success_criteria);
          write(`  Graded: ${result.grading.passed}/${result.grading.total} criteria passed.`);
        } catch (error) {
          result.gradingError = error.message;
          writeErr(`  Grading failed: ${error.message}`);
        }
      }
    } catch (error) {
      result.error = error.message;
      writeErr(`  Failed: ${error.message}`);
    }
    results.push(result);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    repo: "WordPress/agent-skills",
    model,
    judgeModel,
    baseUrl,
    results,
    summary: summarizeResults(results),
  };
  const { markdownPath, jsonPath } = writeReportFiles(repoRoot, args.out || env.EVAL_OUT, report);
  const summary = report.summary;
  write(
    `Eval complete: ${summary.scenarios} scenario(s), ${summary.graded} graded, ${summary.criteriaPassed}/${summary.criteriaTotal} criteria passed, ${summary.errors} error(s).`
  );
  write(`Report: ${path.relative(repoRoot, markdownPath) || markdownPath}`);
  write(`JSON:   ${path.relative(repoRoot, jsonPath) || jsonPath}`);
  return summary.errors > 0 ? 1 : 0;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  try {
    process.exitCode = await runCli(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`Error: ${error.message}\n`);
    process.exitCode = 1;
  }
}
