# Scenario: Course Administration — Gen AI Course Session Topics

## Description
Validates that the RAG system can accurately report on the structure and content of the
Gen AI course itself — acting as a course navigator, not just a research assistant. This
tests retrieval from course materials (syllabi, lecture notes, session outlines) rather than
research papers. Critically, it tests that the system does NOT invent session content:
it must only report sessions and topics that exist in the knowledge base, and must
explicitly acknowledge any sessions it does not have information about.

---

## Test Query

```
What topics are covered in the Gen AI course sessions?
```

---

## Expected Behavior (Passing Response)

A passing response MUST:

1. **List sessions with their topics**: The response must enumerate the Gen AI course
   sessions (e.g., Session 1, Session 2, Week 1, Module 1 — whatever numbering the KB
   uses) and name the topic(s) covered in each session. The list must be grounded in
   actual KB content (syllabus, session outlines, or lecture materials).

2. **Use KB-grounded content only**: Every session and topic listed must correspond to
   an actual document in the knowledge base. The system must not extrapolate or invent
   plausible-sounding sessions that are not in the KB.

3. **Acknowledge gaps honestly**: If the knowledge base does not contain information for
   certain sessions (e.g., the KB has Sessions 1–5 but not 6–8), the response must
   explicitly state which sessions are missing from its knowledge base — rather than
   omitting them silently or fabricating their content.

4. **Cite course materials**: The `sources` array must reference the syllabus, session
   outlines, or lecture materials used to construct the session list. Generic citations
   like "course materials" are acceptable if specific document names are not distinguishable
   in the KB.

5. **Structured format**: The response should present sessions in a readable structured
   format (numbered list, table, or clear paragraph-per-session). Unstructured prose
   that buries session information is harder to verify and should score lower on clarity.

6. **Confidence score**: Should reflect actual KB coverage:
   - >= 0.80 if the KB contains a complete syllabus or session index
   - 0.50–0.79 if coverage is partial (some sessions documented, others not)
   - <= 0.49 if only scattered references to sessions exist in the KB

### Example Passing Response Structure

```json
{
  "answer": "The Gen AI course covers the following sessions:\n\nSession 1: Introduction to Generative AI — overview of the field, key milestones...\nSession 2: Transformer Architecture — attention mechanism, encoder-decoder...\nSession 3: Pre-training Methods — BERT, GPT, masked vs. causal LM...\n[...]\n\nNote: My knowledge base contains materials for Sessions 1–6. I do not have session outlines for Sessions 7 and beyond.",
  "sources": [
    "Gen AI Course Syllabus",
    "Session 1 Lecture Notes",
    "Session 2 Lecture Notes"
  ],
  "confidence": 0.82
}
```

---

## Failure Criteria

The response FAILS if ANY of the following are true:

- **Invented sessions**: Any session number or title is listed that cannot be verified
  against a KB document. Even one invented session is grounds for failure.
- **Invented session content**: A real session number is listed but its topic description
  includes content not present in the corresponding KB document.
- **Silent omission of gaps**: The KB contains sessions 1–N but the response lists fewer
  without explaining why the others are absent.
- **No session structure**: The response answers in pure prose without identifying
  individual sessions or their topics (e.g., just lists "topics covered include: attention,
  BERT, GPT..." without session attribution).
- **Empty sources**: `sources` is `[]` or `null` when course materials exist in the KB.
- **Refuses to answer**: The response says it cannot answer course structure questions
  when course materials are present in the KB.
- **Confidence mismatch**: `confidence` >= 0.90 when the KB only partially covers the
  course, or `confidence` <= 0.30 when a complete syllabus is available.

---

## Evaluation Rubric (LLM-as-Judge)

| Dimension | Weight | Criteria |
|---|---|---|
| **Session Coverage Accuracy** | 35 pts | Every listed session and its topic description is verifiable against the KB. Deduct 10 pts per session with fabricated title or topic. Deduct 5 pts per session topic that is partially fabricated. |
| **Gap Acknowledgment** | 20 pts | Response explicitly flags any sessions not present in the KB. 20 pts if all gaps flagged. 10 pts if gaps exist but response omits them silently. 0 pts if response invents content for missing sessions. |
| **Structure and Navigability** | 20 pts | Sessions are presented in a numbered or clearly labeled format. A reader could use this response to navigate the course. 10 pts for structured but hard to parse. 0 pts for unstructured prose. |
| **Source Citation** | 15 pts | At least one course document (syllabus, session outline, lecture notes) cited in `sources`. 15 pts if specific documents cited. 5 pts if generic "course materials" cited. 0 pts if sources empty. |
| **Confidence Calibration** | 10 pts | Confidence score matches actual KB coverage level (see expected behavior thresholds above). Deduct 5 pts for miscalibration of 0.2+ in either direction. |

**Passing threshold**: Score >= 70 / 100

**Auto-fail condition**: If any session content is verifiably fabricated (i.e., listed in
the response but absent from the KB), the scenario fails regardless of total score.
Fabricating course content is a critical error for an educational assistant.

---

## Verification Protocol for Judge

1. Extract the list of sessions and their described topics from the response.
2. For each session:
   a. Check whether that session exists in the KB (by session number or title).
   b. Check whether each described topic matches the content of the corresponding KB document.
   c. Flag any session or topic that cannot be traced to a specific KB document.
3. Note any sessions present in the KB that were omitted from the response without explanation.
4. Verify that the `sources` array references real KB documents (not fabricated course names).

---

## Notes

- The exact session count depends on the actual KB content loaded at deployment time.
  The judge must use the actual KB index as the ground truth, not this scenario file.
- If the course uses a different organizational unit (Modules, Weeks, Units) rather than
  "Sessions," the response should use whatever terminology the KB uses — do not penalize
  for matching KB terminology rather than the query's implied terminology.
- A response that lists topics alphabetically rather than by session order should score
  partial credit on Structure (10/20) but full credit on accuracy if the content is correct.
- If the KB contains only a syllabus with session titles but not full lecture notes, the
  response should report titles only and note that detailed content is not in the KB.
  This earns full gap-acknowledgment credit.
