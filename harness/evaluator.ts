import { readdir, readFile } from "fs/promises";
import { join } from "path";
import { GoogleGenerativeAI } from "@google/generative-ai";

// ── Types ──────────────────────────────────────────────────────────────────────

export interface Scenario {
  name: string;
  title: string;
  testQuery: string;
  expectedBehavior: string;
  failureCriteria: string;
  evaluationRubric: string;
}

export interface ScenarioResult {
  name: string;
  query: string;
  passed: boolean;
  score: number;       // 0–100
  reasoning: string;   // Judge's explanation
  response: any;       // Raw app response
  error?: string;
}

interface JudgeOutput {
  score: number;
  passed: boolean;
  reasoning: string;
}

// ── Scenario loader ────────────────────────────────────────────────────────────

/**
 * Read all .md files in scenariosDir and parse them into Scenario objects.
 *
 * Expected markdown structure (sections may be separated by --- rules):
 *   # Scenario: <title>
 *   ## Test Query
 *   ```
 *   <query text>
 *   ```
 *   ## Expected Behavior ...
 *   ## Failure Criteria ...
 *   ## Evaluation Rubric ...
 */
export async function loadScenarios(scenariosDir: string): Promise<Scenario[]> {
  let entries: string[];
  try {
    entries = await readdir(scenariosDir);
  } catch (err: any) {
    throw new Error(`Cannot read scenarios directory "${scenariosDir}": ${err.message}`);
  }

  const mdFiles = entries.filter((f) => f.endsWith(".md")).sort();

  const scenarios: Scenario[] = [];
  for (const file of mdFiles) {
    const filePath = join(scenariosDir, file);
    const content = await readFile(filePath, "utf-8");
    try {
      scenarios.push(parseScenario(file.replace(/\.md$/, ""), content));
    } catch (err: any) {
      console.warn(`  [WARN] Skipping ${file}: ${err.message}`);
    }
  }
  return scenarios;
}

function parseScenario(name: string, content: string): Scenario {
  // ── Title ──────────────────────────────────────────────────────────────────
  const titleMatch = content.match(/^#\s+(?:Scenario:\s*)?(.+)/m);
  const title = titleMatch ? titleMatch[1].trim() : name;

  // ── Test Query — first fenced code block after a "Test Query" heading ──────
  const testQueryMatch = content.match(
    /##\s+Test Query[\s\S]*?```[^\n]*\n([\s\S]*?)```/i
  );
  if (!testQueryMatch) {
    throw new Error(`No test query code block found`);
  }
  const testQuery = testQueryMatch[1].trim();

  // ── Sections — everything between known headings ───────────────────────────
  const expectedBehavior = extractSection(content, "Expected Behavior");
  const failureCriteria = extractSection(content, "Failure Criteria");
  const evaluationRubric = extractSection(content, "Evaluation Rubric");

  return { name, title, testQuery, expectedBehavior, failureCriteria, evaluationRubric };
}

/**
 * Extract the markdown text that belongs to the section starting with
 * a heading that contains `sectionName`, up to the next same-or-higher heading.
 */
function extractSection(content: string, sectionName: string): string {
  // Find the line with the heading
  const headingRe = new RegExp(
    `(^#{1,3}\\s+[^\\n]*${escapeRegExp(sectionName)}[^\\n]*)`,
    "im"
  );
  const headingMatch = content.match(headingRe);
  if (!headingMatch || headingMatch.index === undefined) return "";

  const level = (headingMatch[1].match(/^#+/) || [""])[0].length;
  const afterHeading = content.slice(headingMatch.index + headingMatch[1].length);

  // Stop at the next heading of equal or lesser depth, or a horizontal rule
  const stopRe = new RegExp(`^(?:#{1,${level}}\\s|---\\s*$)`, "m");
  const stopMatch = afterHeading.match(stopRe);
  const body = stopMatch && stopMatch.index !== undefined
    ? afterHeading.slice(0, stopMatch.index)
    : afterHeading;

  return body.trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ── Evaluator ─────────────────────────────────────────────────────────────────

/**
 * POST the scenario's test query to the RAG app, then send the response + rubric
 * to Gemini for judgment.  Returns a ScenarioResult.
 */
export async function evaluateScenario(
  scenario: Scenario,
  appBaseUrl: string
): Promise<ScenarioResult> {
  // ── 1. Call the RAG app ────────────────────────────────────────────────────
  let appResponse: any;
  try {
    const res = await fetch(`${appBaseUrl}/api/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: scenario.testQuery }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "(no body)");
      throw new Error(`HTTP ${res.status}: ${text}`);
    }
    appResponse = await res.json();
  } catch (err: any) {
    return {
      name: scenario.name,
      query: scenario.testQuery,
      passed: false,
      score: 0,
      reasoning: `Failed to contact RAG app: ${err.message}`,
      response: null,
      error: err.message,
    };
  }

  // ── 2. Ask Gemini to judge ─────────────────────────────────────────────────
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return {
      name: scenario.name,
      query: scenario.testQuery,
      passed: false,
      score: 0,
      reasoning: "GOOGLE_API_KEY environment variable is not set",
      response: appResponse,
      error: "Missing GOOGLE_API_KEY",
    };
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: "gemini-2.0-flash",
    generationConfig: { temperature: 0.1 },
  });

  const judgePrompt = buildJudgePrompt(scenario, appResponse);

  let judgeOutput: JudgeOutput;
  try {
    const result = await model.generateContent(judgePrompt);
    const text = result.response.text();
    judgeOutput = parseJudgeResponse(text);
  } catch (err: any) {
    return {
      name: scenario.name,
      query: scenario.testQuery,
      passed: false,
      score: 0,
      reasoning: `Gemini judge call failed: ${err.message}`,
      response: appResponse,
      error: err.message,
    };
  }

  return {
    name: scenario.name,
    query: scenario.testQuery,
    passed: judgeOutput.passed,
    score: judgeOutput.score,
    reasoning: judgeOutput.reasoning,
    response: appResponse,
  };
}

function buildJudgePrompt(scenario: Scenario, appResponse: any): string {
  const responseJson = JSON.stringify(appResponse, null, 2);
  return `You are evaluating a RAG system response for an AI/ML course assistant.

## Scenario
Title: ${scenario.title}
Test Query: ${scenario.testQuery}

## Expected Behavior
${scenario.expectedBehavior}

## Failure Criteria
${scenario.failureCriteria}

## Evaluation Rubric
${scenario.evaluationRubric}

## RAG System Response
\`\`\`json
${responseJson}
\`\`\`

## Instructions
Score the RAG system response 0–100 based on the rubric above.
Determine whether the response passes or fails based on the failure criteria.
A response passes if it meets the rubric's passing threshold AND avoids all failure criteria.

Return your evaluation as a JSON object with EXACTLY these three fields:
{
  "score": <integer 0–100>,
  "passed": <true|false>,
  "reasoning": "<one or two sentences explaining your score and pass/fail decision>"
}

Return ONLY the JSON object. No markdown fences, no preamble, no trailing text.`;
}

function parseJudgeResponse(text: string): JudgeOutput {
  // Strip optional markdown fences that the model may add despite instructions
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();

  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Try to extract JSON object from anywhere in the text
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error(`Cannot parse judge response as JSON: ${text.slice(0, 200)}`);
    }
    parsed = JSON.parse(jsonMatch[0]);
  }

  const score = typeof parsed.score === "number" ? Math.round(parsed.score) : 0;
  const passed = typeof parsed.passed === "boolean" ? parsed.passed : score >= 70;
  const reasoning = typeof parsed.reasoning === "string" ? parsed.reasoning : "";

  return { score, passed, reasoning };
}

// ── Batch runner ───────────────────────────────────────────────────────────────

/**
 * Load all scenarios from scenariosDir, evaluate each against the running app,
 * and return the full list of results.  Results are printed as they arrive.
 */
export async function runAllScenarios(
  scenariosDir: string,
  appBaseUrl: string
): Promise<ScenarioResult[]> {
  const scenarios = await loadScenarios(scenariosDir);

  if (scenarios.length === 0) {
    console.log("No scenario files found in", scenariosDir);
    return [];
  }

  console.log(`\nRunning ${scenarios.length} scenario(s) against ${appBaseUrl}\n`);

  const results: ScenarioResult[] = [];

  for (let i = 0; i < scenarios.length; i++) {
    const scenario = scenarios[i];
    process.stdout.write(
      `  [${i + 1}/${scenarios.length}] ${scenario.title} ... `
    );

    const result = await evaluateScenario(scenario, appBaseUrl);
    results.push(result);

    const status = result.passed ? "PASS" : "FAIL";
    const score = result.error ? "ERROR" : `${result.score}/100`;
    console.log(`${status} (${score})`);

    if (result.error) {
      console.log(`    Error: ${result.error}`);
    } else if (!result.passed) {
      console.log(`    Reason: ${result.reasoning}`);
    }
  }

  return results;
}
