# Attractor & Software Factory — Quick Reference

## What Is Attractor?

A **DOT-based pipeline runner** that uses directed graphs (Graphviz DOT syntax) to orchestrate multi-stage AI workflows. Each node is an AI task; edges define flow. The graph IS the workflow.

**Repository**: `~/attractor-specs/` (3 NLSpec files)

---

## Core Vocabulary

| Term | Definition |
|------|-----------|
| **NLSpec** | Natural Language Specification — human-readable spec directly usable by coding agents to implement/validate behavior |
| **Attractor** | The pipeline orchestration engine; parses DOT graphs and executes nodes as AI tasks |
| **Coding Agent Loop** | Inner agentic loop: LLM call → tool execution → truncation → convergence |
| **Unified LLM Client** | Multi-provider abstraction (OpenAI, Anthropic, Gemini) with single interface |
| **Scenario** | End-to-end user story for validation; stored OUTSIDE the codebase (holdout) |
| **Satisfaction Metric** | Probabilistic measure: "what fraction of trajectories through scenarios satisfy the user?" |
| **Digital Twin Universe (DTU)** | Behavioral clones of third-party services for testing at scale |
| **Shift Work** | Separate interactive spec-writing from fully-specified agent execution |
| **Gene Transfusion** | Move working patterns between codebases via concrete exemplars |
| **Pyramid Summaries** | Reversible summarization at multiple zoom levels |
| **Semport** | Semantically-aware code migration between languages/frameworks |

---

## The Three NLSpec Files

### 1. `attractor-spec.md` — Pipeline Orchestration
- DOT graphs define workflows: nodes = tasks, edges = transitions
- Node types: AI task, human review, conditional branch, parallel fan-out
- Supports conditions on edges (`condition="outcome=failure"`)
- State/context flows through the pipeline
- Model stylesheet for per-node LLM configuration

### 2. `coding-agent-loop-spec.md` — Agent Inner Loop
- Session-based: history, steering queue, event emitter, config
- Core loop: LLM call → check for tool calls → execute tools → truncate output → loop
- Provider-aligned toolsets (OpenAI uses apply_patch, Anthropic uses old_string/new_string)
- Steering: inject messages between tool rounds to redirect agent
- Subagents: spawn child sessions for parallel/scoped work
- Loop detection: identify repeating tool call patterns

### 3. `unified-llm-spec.md` — Multi-Provider LLM Client
- Four-layer architecture: Provider Spec → Utilities → Core Client → High-Level API
- Unified Request/Response types across all providers
- Streaming-first design
- Tool calling abstraction
- Retry with backoff for transient errors

---

## Factory Principles (factory.strongdm.ai)

1. **Code must NOT be written by humans** — agents write ALL code from specs
2. **Code must NOT be reviewed by humans** — validation via scenarios, not code review
3. **Compounding correctness** — agent workflows where quality improves over time
4. **LLM-as-judge** — language models evaluate scenario satisfaction
5. **Token expenditure** — minimum $1K/day per engineer indicates adequate factory use
6. **Deliberate naivete** — remove Software 1.0 habits and constraints

---

## Factory Techniques

| Technique | One-Liner |
|-----------|-----------|
| Digital Twin Universe | Clone third-party service behaviors for testing |
| Gene Transfusion | Port working patterns via concrete exemplars |
| The Filesystem | On-disk state as agent memory substrate |
| Shift Work | Separate spec-writing (interactive) from execution (autonomous) |
| Semport | Semantic code migration between languages |
| Pyramid Summaries | Reversible multi-level summarization |

---

## How We Adapt This

For our RAG Professor project, we use Attractor concepts at a **practical scale**:

| Attractor Concept | Our Adaptation |
|-------------------|----------------|
| DOT pipeline | `pipeline.dot` defines build stages for the RAG app |
| NLSpecs | 7 spec files in `specs/` — one per RAG component |
| Coding Agent Loop | Claude Code (Sonnet subagents) as the coding agent |
| Holdout Scenarios | 5 scenario files in `scenarios/` — agent never sees during build |
| Satisfaction Metrics | Gemini-as-judge evaluates scenario responses |
| Shift Work | We write specs (interactive), agents build code (autonomous) |

**Key simplification**: We don't build a full Attractor engine. Claude Code IS our coding agent. The harness just sequences the pipeline and evaluates holdout scenarios.
