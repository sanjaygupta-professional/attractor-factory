import { readFile } from "fs/promises";

export interface PipelineStage {
  name: string;
  prompt: string;
}

export interface PipelineGraph {
  goal: string;
  stages: PipelineStage[];
}

/**
 * Parse a Graphviz DOT file and extract the ordered pipeline stages.
 *
 * The parser is intentionally regex-based — it does not aim for full DOT
 * grammar compliance.  It handles the specific dialect used by pipeline.dot:
 *
 *   graph [ goal="..." ]
 *   nodeName [ prompt="..." ]
 *   A -> B
 *
 * Prompt values may contain literal \n escape sequences which are converted
 * to real newlines before returning.
 *
 * Strategy: strip all quoted strings first (replace with placeholders), then
 * parse edges and attribute blocks against the stripped text, substituting
 * placeholders back as needed.  This prevents -> inside prompt strings from
 * being misidentified as graph edges.
 */
export async function parsePipeline(dotFilePath: string): Promise<PipelineGraph> {
  const raw = await readFile(dotFilePath, "utf-8");

  // ── 1. Extract all quoted string literals and replace with placeholders ────
  // This is the key step: DOT attribute values like prompt="..." may contain
  // "->" which would confuse a naive edge regex.  We stash them first.
  const strings: string[] = [];
  const stripped = raw.replace(/"((?:[^"\\]|\\.)*)"/gs, (_match, inner) => {
    const idx = strings.length;
    strings.push(inner);
    return `"__STR${idx}__"`;
  });

  // Helper to restore a placeholder back to its original value
  const restore = (s: string): string =>
    s.replace(/"__STR(\d+)__"/g, (_, i) => strings[parseInt(i, 10)]);

  // ── 2. Extract graph-level goal ────────────────────────────────────────────
  const goalMatch = stripped.match(/graph\s*\[[^\]]*goal\s*=\s*"__STR(\d+)__"/s);
  const goal = goalMatch ? unescape(strings[parseInt(goalMatch[1], 10)]) : "";

  // ── 3. Extract node prompts ────────────────────────────────────────────────
  // After stripping, node blocks look like:
  //   identifier [ shape=box prompt="__STRn__" ]
  const nodePrompts = new Map<string, string>();

  const nodeBlockRe = /^\s*(\w+)\s*\[([^\]]*)\]/gm;
  for (const match of stripped.matchAll(nodeBlockRe)) {
    const nodeName = match[1].trim();
    if (nodeName === "graph" || nodeName === "edge" || nodeName === "node") continue;

    const attrBlock = match[2];
    const promptMatch = attrBlock.match(/prompt\s*=\s*"__STR(\d+)__"/);
    if (promptMatch) {
      const rawPrompt = strings[parseInt(promptMatch[1], 10)];
      nodePrompts.set(nodeName, unescape(rawPrompt));
    }
  }

  // ── 4. Extract edges (only from the stripped text, so no false positives) ──
  // Match lines like:  A -> B  or  A -> B [label="__STRn__"]
  // The identifiers are simple word characters.
  const edgeRe = /^\s*(\w+)\s*->\s*(\w+)/gm;
  const adjacency = new Map<string, string>(); // from -> to (first occurrence wins)

  for (const match of stripped.matchAll(edgeRe)) {
    const from = match[1].trim();
    const to = match[2].trim();
    if (!adjacency.has(from)) {
      adjacency.set(from, to);
    }
  }

  // ── 5. Follow edge chain from 'start' → ... → 'exit' ──────────────────────
  const orderedNames: string[] = [];
  const visited = new Set<string>();
  let current = adjacency.get("start");

  while (current && current !== "exit" && !visited.has(current)) {
    visited.add(current);
    orderedNames.push(current);
    current = adjacency.get(current);
  }

  // ── 6. Build ordered stages (only nodes that have prompts) ─────────────────
  const stages: PipelineStage[] = orderedNames
    .filter((name) => nodePrompts.has(name))
    .map((name) => ({ name, prompt: nodePrompts.get(name)! }));

  return { goal, stages };
}

/**
 * Pretty-print a stage's metadata to stdout.
 */
export function logStage(stage: PipelineStage, index: number, total: number): void {
  const bar = "─".repeat(60);
  const header = `Stage ${index + 1}/${total}: ${stage.name.toUpperCase()}`;
  console.log(`\n${bar}`);
  console.log(` ${header}`);
  console.log(`${bar}`);
  console.log(`\nPrompt:\n`);

  // Indent each line of the prompt for readability
  const indented = stage.prompt
    .split("\n")
    .map((l) => `  ${l}`)
    .join("\n");
  console.log(indented);
  console.log();
}

// ── Helpers ────────────────────────────────────────────────────────────────────

/**
 * Convert escape sequences in DOT attribute strings to their actual characters.
 * DOT uses \" for literal quotes and \n for newlines inside string literals.
 */
function unescape(value: string): string {
  return value.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}
