# Attractor / Software Factory — Methodology Evaluation

**Project**: Professor RAG — AI Teaching Assistant for university courses
**Date**: 2026-02-20
**Evaluator**: Human-in-the-loop session log

---

## What Is the Attractor/Software Factory Methodology?

The methodology treats software development as a spec-driven attractor problem. Instead of writing code directly, you write precise natural-language specifications (NLSpecs) that fully describe the desired behavior, then delegate implementation to AI agents. A set of holdout scenarios (never shown to the agents) acts as the validation oracle. The loop runs until the system converges on all scenarios passing.

The name "attractor" comes from dynamical systems: the spec defines a basin of attraction, and iterative validate-fix cycles are the trajectory that converges toward it.

**Core loop:**

```
Write Specs → Agent Generates Code → Run Holdout Scenarios → Identify Failures → Fix → Repeat
```

---

## Spec vs. Code Ratio

### Spec Files (inputs to agents)

| File | Lines | Role |
|---|---|---|
| `specs/architecture.md` | 152 | System topology, service boundaries |
| `specs/kb-ingestion.md` | 180 | Knowledge base ingestion pipeline |
| `specs/chunking-embedding.md` | 195 | Chunking strategy, embedding model |
| `specs/retrieval.md` | 261 | Vector search, ranking, reranking |
| `specs/vector-store.md` | 281 | Storage layer, fallback behavior |
| `specs/generation.md` | 320 | LLM prompting, response modes |
| `specs/web-ui.md` | 419 | UI layout, interaction patterns |
| `scenarios/basic-retrieval.md` | 97 | Holdout scenario 1 |
| `scenarios/citation-accuracy.md` | 107 | Holdout scenario 2 |
| `scenarios/course-admin.md` | 131 | Holdout scenario 3 |
| `scenarios/multi-doc-synthesis.md` | 128 | Holdout scenario 4 |
| `scenarios/out-of-scope.md` | 103 | Holdout scenario 5 |
| `pipeline.dot` | 68 | DAG defining 9 pipeline stages |
| `REFERENCE.md` | 92 | API contracts, data schemas |
| **Total** | **2,534** | |

### Generated Code (output from agents)

| File | Lines | Description |
|---|---|---|
| `src/ingest/loader.ts` | 232 | PDF/DOCX/MD/TXT document loader |
| `src/ingest/chunker.ts` | 176 | Sliding-window text chunker |
| `src/embed/embedder.ts` | 101 | Gemini embedding client |
| `src/store/fallback.ts` | 120 | In-memory vector store fallback |
| `src/store/index.ts` | 52 | Store abstraction layer |
| `src/retrieve/retriever.ts` | 93 | Cosine similarity retriever |
| `src/generate/generator.ts` | 195 | Gemini generation with modes |
| `src/routes/api.ts` | 68 | Express API routes |
| `src/routes/ingest.ts` | 53 | Ingest endpoint |
| `src/public/index.html` | 699 | Full web UI (single-file) |
| `src/config.ts` | 14 | Configuration constants |
| `src/index.ts` | 52 | Server entrypoint |
| `scripts/ingest-all.ts` | 64 | Batch ingestion script |
| `scripts/test-loader.ts` | 4 | Loader smoke test |
| `scripts/test-chunker.ts` | 15 | Chunker smoke test |
| **Total** | **1,938** | |

### Ratio Summary

| Metric | Value |
|---|---|
| Spec input lines | 2,534 |
| Generated code lines | 1,938 |
| Spec-to-code ratio | 1.31 : 1 |
| Spec files | 14 |
| Generated files | 15 |

**Observation**: The spec is longer than the generated code. This is the opposite of the intuition that specs should be compact. The specs needed to be this precise — vague specs produced vague code. The density of spec content (edge cases, error modes, data schemas, mode definitions) directly controlled the quality of the first-pass generated code.

---

## Pipeline Execution

The build pipeline was defined as a 9-stage DAG in `pipeline.dot`.

| Stage | Name | Agent | Notes |
|---|---|---|---|
| 1 | scaffold | Sonnet subagent (pass 1) | Project structure, tsconfig, package.json |
| 2 | loader | Sonnet subagent (pass 1) | PDF/DOCX/MD/TXT ingestion |
| 3 | chunker | Sonnet subagent (pass 1) | Sliding-window chunker |
| 4 | embedder | Sonnet subagent (pass 1) | Gemini embedding client |
| 5 | store | Sonnet subagent (pass 2) | Vector store + fallback |
| 6 | retriever | Sonnet subagent (pass 2) | Cosine similarity retrieval |
| 7 | generator | Sonnet subagent (pass 2) | LLM generation with modes |
| 8 | integration | Human | API routes, server wiring, debugging |
| 9 | validation | Harness evaluator | Holdout scenario runner |

**What "two passes" means**: The first Sonnet subagent was given stages 1–4 and attempted to build the full system. It produced working scaffold, loader, chunker, and embedder. Stages 5–7 were deferred to a second subagent because the context window was saturating and the first agent was generating less precise code toward the end. The second agent had fresher context and produced tighter implementations.

**Stage 8 (integration) required human work** because:
- The API route wiring had mismatched type expectations between the retriever and generator interfaces
- The server startup sequence had a race condition on vector store initialization
- Port conflict management required iterative shell debugging (nohup, process kills, port checks)

This was the most expensive human stage — approximately 45 minutes of debugging.

---

## Holdout Scenario Results

Scenarios were never shown to the agents during code generation. They served as an independent oracle.

### Round-by-Round Results

| Round | Trigger | Result | Notes |
|---|---|---|---|
| Round 1 | First working server | 3/5 | out-of-scope and multi-doc-synthesis failed |
| Round 2 | After relevance gate fix | 1/5 | Server restart issue — old code still served; misleading results |
| Round 3 | After confirmed restart | 2/5 | Relevance gate working; generation prompts still weak |
| Round 4 | After prompt improvements | 5/5 | All scenarios passed |

**Round 2 anomaly**: This round appeared to regress from Round 1. The actual cause was that the harness was hitting a cached server process running old code. Once the process was cleanly killed and restarted, Round 3 reflected the true state of the system. This was a confounding factor in the validate-fix loop and cost roughly one full iteration.

### Final Scores (Round 4)

| Scenario | Score | Threshold | Status |
|---|---|---|---|
| basic-retrieval | 70/100 | 70 | PASS (boundary) |
| citation-accuracy | 85/100 | 70 | PASS |
| course-admin | 85/100 | 70 | PASS |
| multi-doc-synthesis | 75/100 | 70 | PASS |
| out-of-scope | 95/100 | 70 | PASS |

**Overall: 5/5 scenarios passing**

The boundary pass on `basic-retrieval` (exactly 70/100) is worth noting. The retrieval quality is adequate but not strong. A higher threshold would have required further tuning of the chunking strategy or embedding model parameters.

---

## Bugs Found and Fixed

Four distinct bugs were identified and fixed across the validate-fix cycles. They fell into three categories: code bugs, configuration bugs, and design gaps.

### Bug 1: Chunker Infinite Loop
**Category**: Code bug
**Symptom**: Ingest hung indefinitely on any document over a few paragraphs
**Root cause**: The sliding-window chunker calculated `advance = chunkSize - overlap`. When `overlap >= chunkSize`, advance was zero or negative, producing an infinite loop.
**Fix**: Added `minAdvance = Math.max(1, chunkSize - overlap)` guard before the loop. Single line of code.
**Detection method**: Manual ingestion test — the process never returned.

### Bug 2: Wrong Gemini Embedding Model Name
**Category**: Configuration bug
**Symptom**: All embedding calls returned HTTP 404
**Root cause**: The spec referenced `text-embedding-004` (OpenAI naming convention influenced the spec author). The actual Gemini model identifier is `gemini-embedding-001`.
**Fix**: Updated `src/config.ts` model name constant.
**Detection method**: API error logs during first ingest attempt. Confirmed by querying available models via the Gemini API.

### Bug 3: No Out-of-Scope Detection
**Category**: Design gap
**Symptom**: The system answered questions about topics completely unrelated to the ingested course material, fabricating plausible-sounding but incorrect content.
**Root cause**: The retriever returned chunks ranked by cosine similarity regardless of absolute score. Even a score of 0.35 would pass through to the generator.
**Fix**: Added a relevance gate at 0.70 cosine similarity threshold in `src/retrieve/retriever.ts`. Queries where all top-k chunks fall below threshold return a "no relevant course material found" response without invoking the LLM.
**Detection method**: `out-of-scope` holdout scenario failure (Round 1).

### Bug 4: Weak Generation Prompts
**Category**: Prompt engineering
**Symptom**: `explain` mode responses omitted mathematical derivations. `connect` mode responses cited the same source document twice instead of synthesizing across documents.
**Root cause**: The generation spec described the *intent* of each mode but did not write the actual prompt text. The agent authored prompts that were semantically correct but behaviorally underspecified.
**Fix**: Rewrote the system prompt for `explain` mode to explicitly require: step-by-step derivation, intermediate steps shown, LaTeX notation for formulas. Rewrote `connect` mode to require: minimum two distinct source documents, explicit contrast or synthesis statement.
**Detection method**: `multi-doc-synthesis` and `citation-accuracy` holdout scenario failures (Round 3).

---

## Human Interventions

Human work that was not delegated to agents, in order of occurrence:

1. **Chunker bug diagnosis** — Read the chunker source, identified the advance calculation error, wrote the minAdvance fix. (~10 minutes)

2. **Embedding model name correction** — Hit the 404, queried the Gemini API for available model names, updated the config constant. (~5 minutes)

3. **Stage 8 integration wiring** — Connected retriever output types to generator input types, fixed server initialization order, resolved a TypeScript interface mismatch between `src/store/index.ts` and `src/retrieve/retriever.ts`. (~45 minutes)

4. **Relevance threshold analysis** — After Round 1, pulled retrieval scores for the `out-of-scope` test queries manually, inspected score distributions, set threshold at 0.70 based on observed gap between relevant (0.73–0.91) and irrelevant (0.31–0.58) scores. (~20 minutes)

5. **Generation prompt rewriting** — Read the failing scenario rubrics, diagnosed which mode behaviors were missing, rewrote prompts in `src/generate/generator.ts` with explicit behavioral requirements. (~30 minutes)

6. **Server process management** — Multiple instances of: kill stale server, clear port 3000, restart with nohup, verify PID, confirm new code is running. Scattered across all rounds. (~20 minutes total)

**Total estimated human intervention**: ~130 minutes across 4 validation rounds spanning a multi-hour session.

---

## Verdict: Did the Methodology Work?

### What Worked

**The specs enabled working code in two agent passes.** Both Sonnet subagents produced code that was structurally correct and matched the spec's module boundaries. The first agent did not need to be corrected on architecture — it followed the DAG, created the right files, and used the right interfaces. This is a meaningful result. An agent given only a task description ("build a RAG system for a professor") would have made entirely different structural choices.

**The holdout scenarios caught real issues the specs missed.** The specs described behavior but did not enumerate edge cases like: what happens when no relevant chunks exist, or what the exact prompt wording needs to be for math explanations. The scenarios surfaced these gaps in Rounds 1 and 3. Without the oracle, both the out-of-scope fabrication bug and the weak prompt bug would have shipped undetected.

**The validate-fix loop converged.** Starting at 3/5, the system reached 5/5 in four rounds. Each round produced a targeted fix rather than a rewrite. The methodology did not require starting over — it produced incremental, localized corrections. This is the core promise of the attractor model: the system pulls toward the spec.

**Separation of concerns held.** Because each spec file mapped to a distinct module (chunker.ts, retriever.ts, generator.ts), bugs were localized. Fixing the relevance gate required touching one file. Fixing the prompts required touching one function in one file. No bug fix caused a cascade.

### What Did Not Work

**The spec did not cover API surface contracts precisely enough.** The integration stage required human work because the spec described what modules should do, not what TypeScript types they should expose to each other. Interface mismatches between modules are not caught by behavioral specs — they require type contracts or integration tests.

**Prompt engineering is outside the scope of current agent capability.** The agents can write prompts, but they cannot iterate on them based on behavioral feedback. Prompt tuning required human judgment: reading a failing scenario rubric, understanding what behavioral signal was missing, and translating that into prompt instruction. This is not a failure of the methodology — it is an honest boundary of what agents can do today.

**The Round 2 server restart issue cost a full iteration.** Infrastructure state (which process is running, which version of code) is not tracked by the methodology. One spurious round of failures due to stale server state consumed diagnostic time and delayed convergence. In a production pipeline, the harness should enforce a clean server restart before each evaluation run.

**Spec lines > code lines is a warning sign.** A 1.31:1 spec-to-code ratio means the specs are doing the thinking but the agents are not amplifying. The ideal ratio for this methodology to justify itself is probably 1:3 or better — write one line of spec, get three lines of correct code. At parity, the spec-writing labor approaches the coding labor. This project is at the low end of complexity where the methodology pays off.

### Where the Methodology Works Best

This project is a good example of the "medium complexity sweet spot":

- The domain is well-understood (RAG pipelines are documented extensively in training data)
- The architecture is decomposable into independent modules
- The behavior can be specified precisely in natural language
- The evaluation criteria can be encoded in scenario rubrics

The methodology struggles at the extremes:
- **Too simple**: For a 50-line script, writing specs takes longer than writing the code.
- **Too complex**: For systems with deep runtime dependencies, distributed state, or novel algorithms, the spec cannot be precise enough for agents to generate correct code without significant hand-holding.

### Summary Assessment

| Claim | Verdict |
|---|---|
| Specs enable working code without step-by-step guidance | Confirmed |
| Holdout scenarios catch spec gaps | Confirmed |
| Validate-fix loop converges | Confirmed |
| Human intervention is eliminated | False — ~130 min of human work required |
| Methodology scales to integration-level bugs | Partial — structural bugs yes, type-level bugs no |
| Prompt engineering can be delegated | False — requires human judgment on behavioral feedback |

**Bottom line**: The Attractor/Software Factory methodology delivered a working system in significantly less human coding time than writing the equivalent code from scratch would require. The human effort shifted from implementation to specification, debugging, and prompt tuning. For medium-complexity, well-understood problem domains with clear behavioral requirements, this is a net win. The validate-fix loop is the mechanism that makes it reliable — without holdout scenarios, the methodology has no convergence criterion and the agents have no feedback signal.

The methodology is not "zero human" — it is "human-in-the-loop at a higher level of abstraction."

---

## Appendix: File Inventory

### Spec Files (attractor inputs)
```
attractor-factory/
  pipeline.dot                    (68 lines)  — 9-stage build DAG
  REFERENCE.md                    (92 lines)  — API contracts, data schemas
  specs/
    architecture.md              (152 lines)
    kb-ingestion.md              (180 lines)
    chunking-embedding.md        (195 lines)
    retrieval.md                 (261 lines)
    vector-store.md              (281 lines)
    generation.md                (320 lines)
    web-ui.md                    (419 lines)
  scenarios/
    basic-retrieval.md            (97 lines)
    out-of-scope.md              (103 lines)
    citation-accuracy.md         (107 lines)
    multi-doc-synthesis.md       (128 lines)
    course-admin.md              (131 lines)
```

### Generated Code (attractor outputs)
```
output/professor-rag/
  src/
    config.ts                     (14 lines)
    index.ts                      (52 lines)
    store/index.ts                (52 lines)
    routes/ingest.ts              (53 lines)
    routes/api.ts                 (68 lines)
    retrieve/retriever.ts         (93 lines)
    embed/embedder.ts            (101 lines)
    store/fallback.ts            (120 lines)
    ingest/chunker.ts            (176 lines)
    generate/generator.ts        (195 lines)
    ingest/loader.ts             (232 lines)
    public/index.html            (699 lines)
  scripts/
    test-loader.ts                 (4 lines)
    test-chunker.ts               (15 lines)
    ingest-all.ts                 (64 lines)
```
