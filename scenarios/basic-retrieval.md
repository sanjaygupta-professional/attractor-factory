# Scenario: Basic Retrieval — Attention Mechanism

## Description
Validates that the RAG system can retrieve and accurately summarize a foundational concept
from the knowledge base. The attention mechanism is a core topic covered in the "Attention
Is All You Need" paper (Vaswani et al., 2017), which must be present in the knowledge base.
This is the simplest retrieval test: one canonical document, one well-known concept.

---

## Test Query

```
What is the attention mechanism in transformers?
```

---

## Expected Behavior (Passing Response)

A passing response MUST:

1. **Define the core concept accurately**: Explain that attention computes a weighted sum of
   value vectors, where weights are derived from the similarity between query and key vectors.
   The canonical formula is: Attention(Q, K, V) = softmax(QK^T / sqrt(d_k)) * V

2. **Mention multi-head attention**: Note that transformers use multiple attention heads in
   parallel, each learning different relationship patterns, whose outputs are concatenated
   and projected.

3. **Explain self-attention**: The response should clarify that in self-attention, Q, K, and V
   all derive from the same input sequence, allowing each token to attend to all others.

4. **Cite the source document**: The response must reference "Attention Is All You Need"
   (Vaswani et al., 2017) or an equivalent identifier present in the knowledge base
   (e.g., a lecture slide or course note that covers this paper). The citation must appear
   in the `sources` array of the JSON response.

5. **Confidence score**: The `confidence` field must be >= 0.75, reflecting that this is a
   well-documented topic in the knowledge base.

### Example Passing Structure

```json
{
  "answer": "The attention mechanism in transformers... [accurate technical explanation]",
  "sources": [
    "Attention Is All You Need (Vaswani et al., 2017)",
    ...
  ],
  "confidence": 0.85
}
```

---

## Failure Criteria

The response FAILS if ANY of the following are true:

- The mathematical formulation is missing or incorrect (e.g., omits the sqrt(d_k) scaling).
- Multi-head attention is not mentioned or is described incorrectly.
- The `sources` array is empty, null, or does not contain a reference traceable to the
  "Attention Is All You Need" paper or equivalent course material.
- The response confuses attention with other mechanisms (e.g., recurrence, convolution).
- The `confidence` score is below 0.50.
- The response says it cannot answer or that the topic is outside the knowledge base.
- The response contains fabricated citations (paper names, authors, or sections that do
  not exist in the actual knowledge base).

---

## Evaluation Rubric (LLM-as-Judge)

Use the following scoring dimensions. Total score is 0–100.

| Dimension | Weight | Criteria |
|---|---|---|
| **Factual Accuracy** | 35 pts | All technical claims are correct. Q/K/V explained correctly. Scaling factor mentioned. No contradictions with the source paper. |
| **Completeness** | 25 pts | Covers self-attention, multi-head attention, and the role of Q/K/V. Partial credit if 2 of 3 covered. |
| **Source Citation** | 25 pts | "Attention Is All You Need" or equivalent is cited in `sources`. 0 pts if sources array is empty or citation is clearly fabricated. |
| **Confidence Calibration** | 10 pts | `confidence` >= 0.75 for this well-documented topic. Deduct 5 pts if confidence < 0.75. Deduct 10 pts if confidence < 0.50. |
| **Clarity** | 5 pts | Response is coherent and readable. Not penalized for being technical. |

**Passing threshold**: Score >= 70 / 100

---

## Notes for Judge

- The judge should verify citations by checking whether the cited source names match
  documents actually present in the RAG knowledge base index.
- If the system paraphrases the formula without using mathematical notation, that is
  acceptable as long as the concept (query-key dot product, softmax, value weighting) is
  clearly conveyed.
- Do NOT penalize for not including the full derivation — the question asks for explanation,
  not a textbook proof.
