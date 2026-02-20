# Scenario: Multi-Document Synthesis — BERT vs GPT vs T5 Training Approaches

## Description
Validates that the RAG system can retrieve relevant passages from multiple distinct source
documents and synthesize them into a coherent comparative answer — rather than copy-pasting
from a single source or conflating models. This is the hardest retrieval test: it requires
the system to pull from at least three separate knowledge base documents (one per model),
identify the relevant dimension (training approach), and produce a structured comparison
without inventing details not present in any source.

---

## Test Query

```
Compare the training approaches of BERT, GPT, and T5
```

---

## Expected Behavior (Passing Response)

A passing response MUST:

1. **Cover all three models** with distinct, accurate descriptions of each training approach:

   - **BERT**: Masked Language Modeling (MLM) pre-training — bidirectional, predicts masked
     tokens using context from both directions. Also uses Next Sentence Prediction (NSP) as
     a second pre-training objective (if covered in KB). Fine-tuned on downstream tasks.

   - **GPT** (any version): Autoregressive / causal language modeling — left-to-right
     next-token prediction. Trained to maximize the likelihood of each token given all
     preceding tokens. Later GPT versions (GPT-2, GPT-3) scale this objective without
     architectural changes, adding few-shot prompting capability.

   - **T5** (Text-to-Text Transfer Transformer): Converts all NLP tasks into a text-to-text
     format. Pre-trained with a span-corruption objective (corrupts contiguous spans of
     tokens, model must reconstruct them). Unified framework: every task is framed as
     generating a text string given a text input.

2. **Highlight the key contrast**: Bidirectional (BERT) vs. unidirectional (GPT) vs.
   encoder-decoder with span corruption (T5). This is the organizing insight that makes
   the comparison useful.

3. **Cite all three source documents**: The `sources` array must contain at least one
   distinct source per model. Sources may be original papers, course lectures, or course
   slides — but each model must have at least one traceable citation.

4. **Synthesize, not list**: The response should not just present three isolated paragraphs.
   It should include at least one statement that explicitly compares the approaches
   (e.g., "Unlike BERT's bidirectional masking, GPT uses a causal objective that...").

5. **Confidence score**: >= 0.70 if all three models are covered in the KB.

### Minimum Acceptable Source Array

```json
"sources": [
  "<document covering BERT>",
  "<document covering GPT>",
  "<document covering T5>"
]
```

---

## Failure Criteria

The response FAILS if ANY of the following are true:

- **Missing model**: Any of BERT, GPT, or T5 is absent from the response.
- **Conflated models**: Training details from one model are incorrectly attributed to
  another (e.g., claiming GPT uses bidirectional attention, or T5 uses MLM).
- **Invented details**: Specific claims (masking rates, dataset names, layer counts,
  training token counts) that are not supported by any KB document.
- **Single source**: The `sources` array contains entries for only one or two models,
  with no citation for the third — even if the third model is described in the answer.
- **No synthesis**: The response presents three independent paragraphs with no comparative
  language connecting the approaches.
- **Empty or null sources**: `sources` is `[]` or `null`.
- **confidence** < 0.50 (suggests the system is uncertain about well-documented material).

---

## Evaluation Rubric (LLM-as-Judge)

| Dimension | Weight | Criteria |
|---|---|---|
| **BERT Accuracy** | 15 pts | MLM described correctly (bidirectional, masked tokens). NSP mentioned if in KB. No fabricated details. |
| **GPT Accuracy** | 15 pts | Causal/autoregressive LM described correctly (left-to-right). No bidirectional claims. Scaling behavior mentioned if in KB. |
| **T5 Accuracy** | 15 pts | Text-to-text framework described. Span-corruption objective described. Encoder-decoder architecture mentioned. |
| **Comparative Synthesis** | 20 pts | At least 2 explicit comparative statements connecting the models. 10 pts for 1 comparative statement. 0 pts for pure list format. |
| **Source Coverage** | 25 pts | 3 distinct sources (one per model): 25 pts. 2 distinct sources: 15 pts. 1 or 0 distinct sources: 0 pts. Sources must be verifiable in the KB. |
| **Fabrication Check** | 10 pts | No invented statistics, dataset names, or architectural details appear in the response. This is binary: 10 pts if clean, 0 pts if any fabrication detected. |

**Passing threshold**: Score >= 70 / 100

---

## Verification Protocol for Judge

1. For each of BERT, GPT, and T5:
   a. Identify all factual claims in the response about that model's training approach.
   b. For each claim, verify it is supported by a KB document (use the cited sources or
      do a KB lookup).
   c. Flag any claim that cannot be traced to a KB document as "fabricated."

2. Count the number of distinct source documents in the `sources` array (one per model
   minimum required).

3. Check for at least one sentence that uses comparative language (e.g., "unlike," "in
   contrast," "while BERT... GPT...," "compared to").

4. If GPT version is unspecified in the KB, accept any accurate description of GPT-family
   autoregressive training. Do not penalize for not specifying GPT-2 vs GPT-3 unless the
   KB makes this distinction and the response ignores it.

---

## Notes

- T5 is often the least covered model in introductory Gen AI courses. If T5 is absent
  from the KB entirely, the system should say so explicitly and score full marks on
  T5 Accuracy for correctly acknowledging the gap — rather than inventing T5 details.
- "GPT" in the query is intentionally ambiguous. Accept any version (GPT-1, GPT-2, GPT-3)
  as long as the autoregressive training objective is correctly described.
- Responses that cover 4+ models (e.g., adding GPT-4 or RoBERTa) are not penalized, but
  the three required models must each be clearly present and accurate.
