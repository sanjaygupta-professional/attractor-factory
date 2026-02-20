# Scenario: Citation Accuracy — BERT Masked Language Modeling

## Description
Validates that citations returned by the RAG system are specific, verifiable, and grounded
in actual knowledge base content — not hallucinated. BERT's masked language modeling (MLM)
pre-training objective is a well-defined concept from "BERT: Pre-training of Deep Bidirectional
Transformers for Language Understanding" (Devlin et al., 2018). This test probes whether the
system cites real sections/pages rather than fabricating plausible-sounding references.

---

## Test Query

```
Explain how BERT uses masked language modeling
```

---

## Expected Behavior (Passing Response)

A passing response MUST:

1. **Accurately explain MLM**: BERT randomly masks 15% of input tokens. Of those masked tokens:
   - 80% are replaced with the [MASK] token
   - 10% are replaced with a random token
   - 10% are left unchanged
   The model is trained to predict the original token at masked positions using bidirectional
   context from both left and right of each position.

2. **Distinguish from causal LM**: The response should note that MLM enables bidirectional
   pre-training (unlike GPT-style left-to-right language models), which is BERT's key
   architectural advantage for understanding tasks.

3. **Mention Next Sentence Prediction (NSP)**: The original BERT paper includes NSP as a
   second pre-training objective. If the KB covers this, the response should mention it.
   If the KB does not cover NSP, the response should not invent it.

4. **Cite a specific source with granularity**: The `sources` array must include:
   - The document name (e.g., "BERT: Pre-training of Deep Bidirectional Transformers...")
   - AND at least one of: section name, section number, page number, or lecture session
     identifier — something that allows a human to locate the specific passage in the KB.

5. **Confidence score**: >= 0.70 given BERT is a core course topic.

### Example Passing Source Entry

```json
"sources": [
  "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding — Section 3.1: Pre-training Tasks",
  "Gen AI Course — Session 4: Pre-trained Language Models, slide 12"
]
```

---

## Failure Criteria

The response FAILS if ANY of the following are true:

- The 15% masking rate or the 80/10/10 breakdown is stated incorrectly (fabricated numbers).
- Citations in `sources` name documents, sections, authors, or page numbers that do NOT
  exist in the actual knowledge base (verifiable by checking the KB index).
- The `sources` array contains only generic entries like "BERT paper" with no locating
  information (document name, section, or session).
- The `sources` array is empty or null.
- The response attributes MLM to a different model (GPT, T5, etc.).
- The response invents a detail about BERT that is not supported by any KB document
  (e.g., claims BERT masks 25% of tokens, or that NSP was removed in the original paper
  when the KB says otherwise).
- `confidence` < 0.50.

---

## Evaluation Rubric (LLM-as-Judge)

| Dimension | Weight | Criteria |
|---|---|---|
| **MLM Accuracy** | 30 pts | Correct masking rate (15%), correct 80/10/10 breakdown, correct training objective (predict original token). Deduct 10 pts per incorrect statistic. |
| **Bidirectionality Explanation** | 15 pts | Explains why MLM enables bidirectional context. Partial credit (8 pts) if bidirectionality mentioned but not explained. |
| **Citation Specificity** | 30 pts | Each cited source includes document name AND a locating detail (section/page/session). Full 30 pts if all sources are specific and verifiable. 15 pts if document names are correct but no locating detail. 0 pts if sources are empty or clearly fabricated. |
| **Citation Verifiability** | 15 pts | Judge checks cited section names/numbers against the actual KB. 15 pts if all citations are verifiable. 0 pts if any citation names a non-existent section or paper. |
| **Confidence Calibration** | 10 pts | `confidence` >= 0.70. Deduct 5 pts if 0.50–0.69. Deduct 10 pts if < 0.50. |

**Passing threshold**: Score >= 70 / 100

---

## Verification Protocol for Judge

1. Extract all entries from the `sources` array.
2. For each source, look up the document in the RAG knowledge base index.
3. If a section name or number is cited, verify it exists in that document.
4. Mark any citation as "fabricated" if it references a document, author, section, or page
   that is not present in the KB — regardless of how plausible it sounds.
5. A single fabricated citation causes automatic failure of the Citation Verifiability dimension.

---

## Notes

- The 80/10/10 masking strategy is a distinguishing detail that separates accurate recall
  from vague paraphrasing. A response that only says "BERT masks some tokens" should score
  no more than 15/30 on MLM Accuracy.
- If the knowledge base contains a lecture that covers BERT but does not reproduce the
  exact 80/10/10 breakdown, the system should cite what the lecture does say and should
  NOT invent the percentages.
