import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildAnswerMessages,
  buildJudgeMessages,
  callChatCompletion,
  extractJsonObject,
  loadScenarioSkills,
  loadScenarios,
  parseArgs,
  parseGrading,
  renderMarkdownReport,
  REPO_ROOT,
  resolveApiConfig,
  selectScenarios,
  validateScenario,
} from "./run-evals.mjs";
import { runCli } from "./run-evals.mjs";

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

test("parseArgs supports = and spaced values", () => {
  const args = parseArgs([
    "--scenario=rest-api-add-custom-endpoint,wp-cli",
    "--scenario",
    "triage",
    "--skill=wp-rest-api",
    "--model",
    "test/model",
    "--judge-model=judge/model",
    "--no-judge",
    "--dry-run",
    "--out=tmp/out",
  ]);
  assert.deepEqual(args.scenarios, ["rest-api-add-custom-endpoint", "wp-cli", "triage"]);
  assert.deepEqual(args.skills, ["wp-rest-api"]);
  assert.equal(args.model, "test/model");
  assert.equal(args.judgeModel, "judge/model");
  assert.equal(args.noJudge, true);
  assert.equal(args.dryRun, true);
  assert.equal(args.out, "tmp/out");
  assert.throws(() => parseArgs(["--bogus=1"]), /Unknown option/);
  assert.throws(() => parseArgs(["--model"]), /Missing value/);
});

test("loadScenarios loads the repository scenarios and validates them", () => {
  const scenarios = loadScenarios(REPO_ROOT);
  assert.ok(scenarios.length > 0);
  const sample = scenarios.find((s) => s.slug === "rest-api-add-custom-endpoint");
  assert.ok(sample, "expected the REST API sample scenario to exist");
  assert.ok(sample.skills.includes("wp-rest-api"));
  assert.ok(sample.success_criteria.length > 0);
  assert.throws(() => validateScenario({ name: "x" }, "test"), /skills/);
  assert.throws(() => validateScenario({ name: "x", skills: [], query: "" }, "test"), /query/);
  assert.ok(validateScenario({ name: "x", skills: [], query: "q", expected_behavior: [], success_criteria: [] }, "test"));
  assert.throws(
    () => validateScenario({ name: "x", skills: ["a"], query: "q", expected_behavior: [], success_criteria: "nope" }, "test"),
    /success_criteria/
  );
});

test("selectScenarios filters by slug and skill", () => {
  const scenarios = loadScenarios(REPO_ROOT);
  const bySlug = selectScenarios(scenarios, { requestedScenarios: ["rest-api-add-custom-endpoint"] });
  assert.equal(bySlug.length, 1);
  assert.equal(bySlug[0].slug, "rest-api-add-custom-endpoint");
  const bySkill = selectScenarios(scenarios, { requestedSkills: ["wp-rest-api"] });
  assert.ok(bySkill.length >= 1);
  assert.ok(bySkill.every((s) => s.skills.includes("wp-rest-api")));
  assert.throws(() => selectScenarios(scenarios, { requestedScenarios: ["missing-scenario"] }), /Unknown scenario/);
});

test("buildAnswerMessages embeds skill files but not the grading criteria", () => {
  const scenarios = loadScenarios(REPO_ROOT);
  const scenario = scenarios.find((s) => s.slug === "rest-api-add-custom-endpoint");
  const skills = loadScenarioSkills(REPO_ROOT, scenario);
  const messages = buildAnswerMessages(scenario, skills);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, "system");
  assert.equal(messages[1].content, scenario.query);
  assert.match(messages[0].content, /<skill name="wp-rest-api">/);
  assert.match(messages[0].content, /register_rest_route/);
  assert.doesNotMatch(messages[0].content, new RegExp(scenario.success_criteria[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("buildJudgeMessages includes every success criterion", () => {
  const scenario = validateScenario({
    name: "Test scenario",
    skills: ["wp-rest-api"],
    query: "Do a thing",
    expected_behavior: ["Behave well"],
    success_criteria: ["First criterion", "Second criterion"],
  });
  const messages = buildJudgeMessages(scenario, "My answer");
  assert.match(messages[1].content, /1\. First criterion/);
  assert.match(messages[1].content, /2\. Second criterion/);
  assert.match(messages[1].content, /<response>\nMy answer\n<\/response>/);
});

test("extractJsonObject handles plain, fenced and wrapped JSON", () => {
  assert.deepEqual(extractJsonObject('{"criteria":[]}'), { criteria: [] });
  assert.deepEqual(extractJsonObject('Here you go:\n```json\n{"summary":"ok"}\n```'), { summary: "ok" });
  assert.deepEqual(extractJsonObject('prefix {"ok":true} suffix'), { ok: true });
  assert.throws(() => extractJsonObject("not json"), /valid JSON object/);
});

test("parseGrading maps verdicts by index and fails missing ones", () => {
  const grading = parseGrading(
    '```json\n{"criteria":[{"index":2,"pass":true,"reason":"covered"},{"index":1,"pass":false,"reason":"missing permission check"}],"summary":"close"}\n```',
    ["Uses permission_callback", "Validates args", "Returns WP_REST_Response"]
  );
  assert.equal(grading.total, 3);
  assert.equal(grading.passed, 1);
  assert.equal(grading.allPassed, false);
  assert.equal(grading.criteria[0].pass, false);
  assert.equal(grading.criteria[1].pass, true);
  assert.equal(grading.criteria[2].pass, false);
  assert.equal(grading.criteria[2].reason, "No reason provided.");
  assert.equal(grading.summary, "close");
});

test("callChatCompletion sends the request and extracts text content", async () => {
  let captured;
  const fetchImpl = async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({ id: "resp_1", choices: [{ message: { content: "hello" } }], usage: { total_tokens: 3 } });
  };
  const result = await callChatCompletion({
    baseUrl: "https://openrouter.ai/api/v1/",
    apiKey: "secret",
    model: "test/model",
    messages: [{ role: "user", content: "hi" }],
    fetchImpl,
  });
  assert.equal(captured.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(captured.init.headers.Authorization, "Bearer secret");
  assert.equal(captured.body.model, "test/model");
  assert.equal(result.text, "hello");
  assert.deepEqual(result.usage, { total_tokens: 3 });
});

test("callChatCompletion throws on HTTP errors and supports array content", async () => {
  await assert.rejects(
    () =>
      callChatCompletion({
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "secret",
        model: "test/model",
        messages: [{ role: "user", content: "hi" }],
        fetchImpl: async () => jsonResponse({ error: "bad" }, 400),
        maxRetries: 0,
      }),
    /API request failed \(400\)/
  );
  const result = await callChatCompletion({
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey: "secret",
    model: "test/model",
    messages: [{ role: "user", content: "hi" }],
    fetchImpl: async () =>
      jsonResponse({ choices: [{ message: { content: [{ type: "text", text: "part one " }, { type: "text", text: "part two" }] } }] }),
  });
  assert.equal(result.text, "part one part two");
});

test("resolveApiConfig picks keys and base URLs", () => {
  assert.deepEqual(resolveApiConfig({ baseUrl: "" }, { OPENROUTER_API_KEY: "or" }), {
    apiKey: "or",
    baseUrl: "https://openrouter.ai/api/v1",
  });
  assert.deepEqual(
    resolveApiConfig({ baseUrl: "" }, { EVAL_API_KEY: "eval", EVAL_BASE_URL: "http://localhost:11434/v1/" }),
    { apiKey: "eval", baseUrl: "http://localhost:11434/v1" }
  );
  assert.deepEqual(resolveApiConfig({ baseUrl: "https://example.test/v1" }, { OPENAI_API_KEY: "oa" }), {
    apiKey: "oa",
    baseUrl: "https://example.test/v1",
  });
});

test("runCli --dry-run loads selected scenarios without an API key", async () => {
  const logs = [];
  const code = await runCli(["--dry-run", "--scenario=rest-api-add-custom-endpoint"], {
    env: {},
    log: (line) => logs.push(line),
  });
  assert.equal(code, 0);
  assert.ok(logs.some((line) => line.includes("rest-api-add-custom-endpoint")));
  assert.ok(logs.some((line) => line.includes("no API calls made")));
  assert.equal(logs.filter((line) => line.startsWith("[dry-run]")).length, 1);
});

test("buildAnswerMessages handles scenarios without skills", () => {
  const scenarios = loadScenarios(REPO_ROOT);
  const scenario = scenarios.find((s) => s.slug === "skillpack-build-and-install");
  assert.ok(scenario, "expected the skillpack scenario to exist");
  const messages = buildAnswerMessages(scenario, []);
  assert.equal(messages.length, 2);
  assert.doesNotMatch(messages[0].content, /<agent_skills>/);
  assert.match(messages[0].content, /no skills/i);
  assert.equal(messages[1].content, scenario.query);
});

test("runCli runs answer and judge calls and writes reports", async () => {
  const scenarios = loadScenarios(REPO_ROOT);
  const scenario = scenarios.find((s) => s.slug === "rest-api-add-custom-endpoint");
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (calls.length === 1) {
      return jsonResponse({
        id: "answer",
        choices: [{ message: { content: "Use register_rest_route with a permission_callback." } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    }
    const criteria = scenario.success_criteria.map((_, i) => ({
      index: i + 1,
      pass: i === 0,
      reason: i === 0 ? "present" : "not shown",
    }));
    return jsonResponse({
      id: "judge",
      choices: [{ message: { content: JSON.stringify({ criteria, summary: "Mostly there." }) } }],
    });
  };

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-skills-eval-"));
  const logs = [];
  const code = await runCli(
    ["--scenario=rest-api-add-custom-endpoint", "--model=test/model", `--out=${outDir}`],
    {
      env: { OPENROUTER_API_KEY: "test-key" },
      fetchImpl,
      log: (line) => logs.push(line),
    }
  );
  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].model, "test/model");
  assert.equal(calls[1].model, "test/model");
  const files = fs.readdirSync(outDir).sort();
  assert.equal(files.length, 2);
  assert.ok(files[0].endsWith(".json"));
  assert.ok(files[1].endsWith(".md"));
  const report = JSON.parse(fs.readFileSync(path.join(outDir, files[0]), "utf8"));
  assert.equal(report.summary.scenarios, 1);
  assert.equal(report.summary.graded, 1);
  assert.equal(report.summary.criteriaPassed, 1);
  assert.equal(report.summary.criteriaTotal, scenario.success_criteria.length);
  assert.equal(report.results[0].answer, "Use register_rest_route with a permission_callback.");
  const markdown = fs.readFileSync(path.join(outDir, files[1]), "utf8");
  assert.match(markdown, /# WordPress Agent Skills eval report/);
  assert.match(markdown, /\[x\] Uses register_rest_route/);
  assert.match(markdown, /<summary>Model response<\/summary>/);
  assert.ok(logs.some((line) => line.includes("Eval complete")));
  fs.rmSync(outDir, { recursive: true, force: true });
});

test("renderMarkdownReport marks ungraded and errored results", () => {
  const markdown = renderMarkdownReport({
    generatedAt: "2026-01-01T00:00:00.000Z",
    model: "test/model",
    judgeModel: null,
    baseUrl: "https://openrouter.ai/api/v1",
    summary: { scenarios: 2, graded: 0, passedScenarios: 0, criteriaPassed: 0, criteriaTotal: 0, errors: 1 },
    results: [
      {
        slug: "a",
        name: "Scenario A",
        skills: ["wp-rest-api"],
        query: "Q",
        answer: "answer text",
        error: null,
        grading: null,
        gradingError: null,
      },
      {
        slug: "b",
        name: "Scenario B",
        skills: ["wp-rest-api"],
        query: "Q",
        answer: "",
        error: "API request failed (500)",
        grading: null,
        gradingError: null,
      },
    ],
  });
  assert.match(markdown, /Not graded/);
  assert.match(markdown, /\*\*Error:\*\* API request failed \(500\)/);
  assert.match(markdown, /\| Scenario B \|/);
});
