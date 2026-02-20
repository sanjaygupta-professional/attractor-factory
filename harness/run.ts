#!/usr/bin/env bun
/**
 * Attractor Harness — CLI entry point
 *
 * Usage:
 *   bun run harness/run.ts --pipeline pipeline.dot
 *   bun run harness/run.ts --pipeline pipeline.dot --from embedding
 *   bun run harness/run.ts --evaluate-only
 *   bun run harness/run.ts --evaluate-only --output results.json
 */

import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { join, dirname, resolve } from "path";
import { createInterface } from "readline";
import { parsePipeline, logStage, type PipelineStage } from "./orchestrator.ts";
import { runAllScenarios, type ScenarioResult } from "./evaluator.ts";

// ── Constants ─────────────────────────────────────────────────────────────────

const PROJECT_ROOT = resolve(import.meta.dir, "..");
const SCENARIOS_DIR = join(PROJECT_ROOT, "scenarios");
const STATE_FILE = join(PROJECT_ROOT, ".harness-state.json");
const DEFAULT_OUTPUT = join(PROJECT_ROOT, "data", "validation-results.json");
const APP_BASE_URL = process.env.APP_BASE_URL ?? "http://localhost:3001";

// ── Arg parsing ────────────────────────────────────────────────────────────────

interface Args {
  pipeline?: string;
  from?: string;
  evaluateOnly: boolean;
  output: string;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const args: Args = { evaluateOnly: false, output: DEFAULT_OUTPUT };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--pipeline" && argv[i + 1]) {
      args.pipeline = argv[++i];
    } else if (arg === "--from" && argv[i + 1]) {
      args.from = argv[++i];
    } else if (arg === "--evaluate-only") {
      args.evaluateOnly = true;
    } else if (arg === "--output" && argv[i + 1]) {
      args.output = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    }
  }

  return args;
}

function printHelp(): void {
  console.log(`
Attractor Harness

USAGE
  bun run harness/run.ts --pipeline <dot-file>  [--from <stage>]
  bun run harness/run.ts --evaluate-only        [--output <json-file>]

OPTIONS
  --pipeline <file>   Path to pipeline.dot (relative to CWD or absolute)
  --from <stage>      Resume from a specific stage name (skip earlier stages)
  --evaluate-only     Run holdout validation scenarios against the running app
  --output <file>     Where to write validation results JSON
                      (default: data/validation-results.json)
  --help, -h          Show this message
`);
}

// ── State management ───────────────────────────────────────────────────────────

interface HarnessState {
  completedStages: string[];
  lastRunAt?: string;
}

async function loadState(): Promise<HarnessState> {
  try {
    const raw = await readFile(STATE_FILE, "utf-8");
    return JSON.parse(raw) as HarnessState;
  } catch {
    return { completedStages: [] };
  }
}

async function saveState(state: HarnessState): Promise<void> {
  state.lastRunAt = new Date().toISOString();
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2), "utf-8");
}

// ── Interactive helpers ────────────────────────────────────────────────────────

function prompt(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function waitForEnter(message = "Press Enter to continue..."): Promise<void> {
  await prompt(message);
}

// ── Pipeline mode ──────────────────────────────────────────────────────────────

async function runPipelineMode(dotFilePath: string, fromStage?: string): Promise<void> {
  const resolvedPath = resolve(dotFilePath);
  if (!existsSync(resolvedPath)) {
    console.error(`Error: pipeline file not found: ${resolvedPath}`);
    process.exit(1);
  }

  console.log(`\nParsing pipeline: ${resolvedPath}`);
  const graph = await parsePipeline(resolvedPath);

  console.log(`\nGoal: ${graph.goal}`);
  console.log(`Stages: ${graph.stages.length}`);

  const state = await loadState();

  // Determine starting index
  let startIndex = 0;
  if (fromStage) {
    const idx = graph.stages.findIndex(
      (s) => s.name.toLowerCase() === fromStage.toLowerCase()
    );
    if (idx === -1) {
      console.error(
        `Error: stage "${fromStage}" not found.\n` +
          `Available stages: ${graph.stages.map((s) => s.name).join(", ")}`
      );
      process.exit(1);
    }
    startIndex = idx;
    console.log(`\nResuming from stage: ${fromStage}`);
  } else if (state.completedStages.length > 0) {
    const lastCompleted = state.completedStages[state.completedStages.length - 1];
    const lastIdx = graph.stages.findIndex((s) => s.name === lastCompleted);
    if (lastIdx !== -1 && lastIdx + 1 < graph.stages.length) {
      const nextStage = graph.stages[lastIdx + 1];
      const answer = await prompt(
        `\nLast completed: "${lastCompleted}". Resume from "${nextStage.name}"? [Y/n] `
      );
      if (answer.toLowerCase() !== "n") {
        startIndex = lastIdx + 1;
      }
    }
  }

  const totalStages = graph.stages.length;

  for (let i = startIndex; i < totalStages; i++) {
    const stage = graph.stages[i];

    logStage(stage, i, totalStages);

    const alreadyDone = state.completedStages.includes(stage.name);
    if (alreadyDone) {
      const answer = await prompt(`  This stage is already marked complete. Skip? [Y/n] `);
      if (answer.toLowerCase() !== "n") {
        console.log(`  Skipped ${stage.name}.`);
        continue;
      }
    }

    await waitForEnter(`  Ready? Press Enter when you have completed "${stage.name}"... `);

    if (!state.completedStages.includes(stage.name)) {
      state.completedStages.push(stage.name);
    }
    await saveState(state);
    console.log(`  Marked "${stage.name}" as complete.\n`);
  }

  console.log("\n" + "=".repeat(60));
  console.log("  Pipeline complete! All stages walked.");
  console.log("=".repeat(60) + "\n");
}

// ── Evaluate mode ──────────────────────────────────────────────────────────────

async function runEvaluateMode(outputPath: string): Promise<void> {
  // Check health first
  console.log(`\nChecking app health at ${APP_BASE_URL}/api/health ...`);
  try {
    const res = await fetch(`${APP_BASE_URL}/api/health`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const health = await res.json() as { status: string; storeType?: string; docCount?: number };
    console.log(`  status   : ${health.status}`);
    if (health.storeType) console.log(`  storeType: ${health.storeType}`);
    if (health.docCount !== undefined) console.log(`  docCount : ${health.docCount}`);
    if (health.status !== "ok") {
      console.error(`\nApp health is not "ok". Aborting evaluation.`);
      process.exit(1);
    }
  } catch (err: any) {
    console.error(`\nFailed to reach app: ${err.message}`);
    console.error(`Make sure the RAG app is running at ${APP_BASE_URL}`);
    process.exit(1);
  }

  // Run all scenarios
  const results = await runAllScenarios(SCENARIOS_DIR, APP_BASE_URL);

  // Print summary table
  printSummaryTable(results);

  // Save results to disk
  const resolvedOutput = resolve(outputPath);
  const outputDir = dirname(resolvedOutput);
  await mkdir(outputDir, { recursive: true });
  await writeFile(
    resolvedOutput,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        appBaseUrl: APP_BASE_URL,
        totalScenarios: results.length,
        passed: results.filter((r) => r.passed).length,
        failed: results.filter((r) => !r.passed).length,
        results,
      },
      null,
      2
    ),
    "utf-8"
  );
  console.log(`\nResults saved to: ${resolvedOutput}`);

  // Exit code
  const anyFailed = results.some((r) => !r.passed);
  if (anyFailed) {
    console.log("\nResult: FAIL — one or more scenarios did not pass.\n");
    process.exit(1);
  } else {
    console.log("\nResult: PASS — all scenarios passed.\n");
    process.exit(0);
  }
}

function printSummaryTable(results: ScenarioResult[]): void {
  if (results.length === 0) {
    console.log("No results to display.");
    return;
  }

  // Column widths
  const nameWidth = Math.max(20, ...results.map((r) => r.name.length));
  const scoreWidth = 7;
  const statusWidth = 6;

  const line = (name: string, score: string, status: string) =>
    `  ${name.padEnd(nameWidth)}  ${score.padStart(scoreWidth)}  ${status}`;

  console.log("\n" + "─".repeat(nameWidth + scoreWidth + statusWidth + 8));
  console.log(line("Scenario", "Score", "Status"));
  console.log("─".repeat(nameWidth + scoreWidth + statusWidth + 8));

  for (const r of results) {
    const scoreStr = r.error ? "ERROR" : `${r.score}/100`;
    const statusStr = r.passed ? "PASS" : "FAIL";
    console.log(line(r.name, scoreStr, statusStr));
  }

  console.log("─".repeat(nameWidth + scoreWidth + statusWidth + 8));

  const passed = results.filter((r) => r.passed).length;
  console.log(`\n  ${passed}/${results.length} scenarios passed`);
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = parseArgs();

  if (args.evaluateOnly) {
    await runEvaluateMode(args.output);
  } else if (args.pipeline) {
    await runPipelineMode(args.pipeline, args.from);
  } else {
    console.error("Error: specify either --pipeline <file> or --evaluate-only");
    console.error("Run with --help for usage.");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fatal:", err.message ?? err);
  process.exit(1);
});
