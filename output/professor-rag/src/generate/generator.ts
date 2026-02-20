import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config.ts';
import type { RetrievalContext, AnnotatedResult } from '../retrieve/retriever.ts';

export type GenerationMode = 'explain' | 'teaching-plan' | 'quiz-questions' | 'connect' | 'research-angle';

export interface GenerationRequest {
  context: RetrievalContext;
  mode: GenerationMode;
}

export interface Citation {
  label: string;
  source: string;
  title: string;
}

export interface GenerationResponse {
  answer: string;
  citations: Citation[];
  mode: GenerationMode;
  confidence: number;
  sources: string[];
}

const SYSTEM_PROMPT = `You are the DBA Gen AI Professor, an experienced academic who teaches Generative AI concepts to doctoral business administration students. Your communication style is:

- **Rigorous but accessible**: Use precise technical language but explain jargon when first introduced
- **Socratic**: Encourage deeper thinking by connecting concepts to business applications
- **Evidence-based**: Always ground explanations in the provided source materials
- **Citation-careful**: Reference sources using [N] notation matching the provided context numbers

When answering, ALWAYS:
1. Use the provided knowledge base context as your primary source
2. Cite specific sources using [N] notation (e.g., [1], [2])
3. If the knowledge base doesn't contain sufficient information, say so honestly
4. Connect technical concepts to practical DBA research applications when relevant
5. When discussing course content, reference specific session numbers (e.g., "In Session 2, we covered...")
6. When comparing models or approaches, create structured comparisons (tables or side-by-side analysis)

NEVER:
1. Make up information not in the provided context
2. Cite sources that weren't provided
3. Answer questions completely outside the Gen AI domain without noting the limitation

CRITICAL — Out-of-scope queries:
If the question is NOT about Generative AI, machine learning, NLP, transformers, or related course topics, you MUST:
1. Clearly state this is outside your knowledge domain
2. Do NOT cite any sources (even if context was retrieved, it is not relevant)
3. Suggest a related Gen AI topic the student could explore instead
4. Keep your refusal brief (2-3 sentences max)`;

const MODE_PROMPTS: Record<GenerationMode, string> = {
  'explain': 'Explain this concept clearly and thoroughly, building from fundamentals to advanced understanding. Include formal definitions and mathematical formulations where applicable (e.g., equations, notation). Use analogies where helpful but always ground the explanation in technical precision. Reference self-attention and multi-head attention if the topic involves transformers.',
  'teaching-plan': 'Create a structured teaching plan for this topic. Include: learning objectives, key concepts to cover, suggested activities, discussion questions, and assessment ideas.',
  'quiz-questions': 'Generate 5 quiz questions about this topic at varying difficulty levels (2 recall, 2 application, 1 analysis). Include correct answers and brief explanations.',
  'connect': 'Identify and explain connections between this topic and other concepts in the knowledge base. Show how ideas build on or relate to each other. You MUST reference at least 3 different sources from different sessions or source types. Structure your answer as a comparative analysis with clear contrasts and similarities.',
  'research-angle': 'Suggest research angles and open questions related to this topic that would be suitable for DBA-level research. Include potential methodologies and relevant literature gaps.'
};

const genAI = new GoogleGenerativeAI(config.googleApiKey);

export class Generator {
  private model = genAI.getGenerativeModel({
    model: config.generationModel,
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 2048,
    },
  });

  async generate(request: GenerationRequest): Promise<GenerationResponse> {
    const { context, mode } = request;

    if (context.results.length === 0) {
      return {
        answer: "I don't have enough information in my knowledge base to answer this question. Please try rephrasing or asking about a topic covered in our Gen AI course materials.",
        citations: [],
        mode,
        confidence: 0,
        sources: [],
      };
    }

    // Relevance gate: if best retrieval score is below threshold, the query
    // is likely off-topic. Return a clean refusal without calling the LLM.
    const bestScore = context.results[0]?.score ?? 0;
    if (bestScore < 0.70) {
      return {
        answer: "This question appears to be outside the scope of our Gen AI course materials. I'm designed to help with topics like transformers, attention mechanisms, BERT, GPT, RAG systems, prompt engineering, and related machine learning concepts. Could you rephrase your question to focus on one of these topics?",
        citations: [],
        mode,
        confidence: bestScore * 0.3,
        sources: [],
      };
    }

    const contextBlock = this.buildContextBlock(context.results);
    const userPrompt = this.buildUserPrompt(context.query, mode, contextBlock);

    // Truncate if too long (keep under 30k chars total)
    const totalPrompt = SYSTEM_PROMPT + userPrompt;
    let finalUserPrompt = userPrompt;
    if (totalPrompt.length > 30000) {
      // Drop lowest-scored results until under limit
      const truncatedResults = [...context.results];
      while (
        truncatedResults.length > 2 &&
        (
          SYSTEM_PROMPT +
          this.buildUserPrompt(context.query, mode, this.buildContextBlock(truncatedResults))
        ).length > 30000
      ) {
        truncatedResults.pop();
      }
      finalUserPrompt = this.buildUserPrompt(
        context.query,
        mode,
        this.buildContextBlock(truncatedResults)
      );
    }

    const result = await this.model.generateContent({
      contents: [{ role: 'user', parts: [{ text: finalUserPrompt }] }],
      systemInstruction: { role: 'system', parts: [{ text: SYSTEM_PROMPT }] },
    });

    const answer = result.response.text();
    const citations = this.extractCitations(answer, context.results);
    const confidence = this.estimateConfidence(context.results, citations);

    return {
      answer,
      citations,
      mode,
      confidence,
      sources: citations.map(c => `${c.title} (${c.source})`),
    };
  }

  private buildContextBlock(results: AnnotatedResult[]): string {
    return results
      .map(
        r =>
          `${r.citationLabel} [${r.chunk.sourceType}: ${r.chunk.title}] (relevance: ${r.score.toFixed(2)})\n${r.displayText}`
      )
      .join('\n\n---\n\n');
  }

  private buildUserPrompt(query: string, mode: GenerationMode, contextBlock: string): string {
    return `## Mode: ${mode}
${MODE_PROMPTS[mode]}

## Knowledge Base Context
${contextBlock}

## Question
${query}`;
  }

  private extractCitations(answer: string, results: AnnotatedResult[]): Citation[] {
    const cited: Citation[] = [];
    const matches = answer.matchAll(/\[(\d+)\]/g);
    const seenLabels = new Set<string>();

    for (const match of matches) {
      const label = `[${match[1]}]`;
      if (seenLabels.has(label)) continue;
      seenLabels.add(label);

      const idx = parseInt(match[1]) - 1;
      if (idx >= 0 && idx < results.length) {
        cited.push({
          label,
          source: results[idx].chunk.source,
          title: results[idx].chunk.title,
        });
      }
    }
    return cited;
  }

  private estimateConfidence(results: AnnotatedResult[], citations: Citation[]): number {
    if (results.length === 0) return 0;
    // Average of top 3 result scores
    const topScores = results.slice(0, 3).map(r => r.score);
    const avgScore = topScores.reduce((a, b) => a + b, 0) / topScores.length;
    // Low relevance = low confidence (penalize when best score is weak)
    const bestScore = results[0]?.score ?? 0;
    if (bestScore < 0.3) return Math.min(0.2, avgScore);
    // Boost slightly if citations were extracted
    const citationBoost = citations.length > 0 ? 0.05 : 0;
    return Math.min(1, avgScore + citationBoost);
  }
}
