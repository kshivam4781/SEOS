import OpenAI from 'openai';
import Constants from 'expo-constants';
import guidelinesData from '../lib/guidelines.json';

export interface RagContext {
  source: string;
  excerpt: string;
}

export interface RagResponse {
  context: RagContext[];
}

type Chunk = {
  source: string;
  text: string;
  embedding: number[];
};

// Initialize OpenAI client
let openaiClient: OpenAI | null = null;

function getOpenAIClient(): OpenAI | null {
  if (!openaiClient) {
    // Get API key from Expo Constants (EXPO_PUBLIC_*) or process.env
    // Expo automatically loads .env files with EXPO_PUBLIC_ prefix
    const apiKey = Constants.expoConfig?.extra?.openaiApiKey || 
                   process.env.EXPO_PUBLIC_OPENAI_API_KEY;
    if (apiKey) {
      openaiClient = new OpenAI({
        apiKey: apiKey,
      });
    } else {
      console.warn('OpenAI API key not found. RAG will use fallback text matching.');
    }
  }
  return openaiClient;
}

function getEmbeddingModel(): string {
  return Constants.expoConfig?.extra?.openaiEmbeddingModel ||
         process.env.EXPO_PUBLIC_OPENAI_EMBEDDING_MODEL ||
         'text-embedding-3-small';
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Simple text matching fallback when embeddings aren't available
function simpleTextMatch(query: string, chunks: Chunk[], topK: number = 3): RagContext[] {
  const queryLower = query.toLowerCase();
  const queryWords = queryLower.split(/\s+/);
  
  const scored = chunks.map(chunk => {
    const textLower = chunk.text.toLowerCase();
    let score = 0;
    
    // Count word matches
    for (const word of queryWords) {
      if (word.length > 2 && textLower.includes(word)) {
        score += 1;
      }
    }
    
    // Bonus for exact phrase match
    if (textLower.includes(queryLower)) {
      score += 5;
    }
    
    return { ...chunk, score };
  });
  
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map(chunk => ({
      source: chunk.source,
      excerpt: chunk.text.slice(0, 300),
    }));
}

/**
 * Retrieves relevant medical guidelines using RAG (Retrieval Augmented Generation)
 * Works entirely within the mobile app - no server needed!
 * @param question - The user's question
 * @param topK - Number of top results to return (default: 3)
 * @returns Promise with relevant guideline excerpts and sources
 */
export async function retrieveGuidelines(question: string, topK: number = 5): Promise<RagResponse> {
  try {
    const chunks = guidelinesData as Chunk[];
    const client = getOpenAIClient();
    
    // If we have OpenAI API key, use embeddings for better results
    if (client) {
      try {
        const embeddingModel = getEmbeddingModel();
        const emb = await client.embeddings.create({
          model: embeddingModel,
          input: question,
        });

        const qEmbedding = emb.data[0].embedding;

        const ranked = chunks
          .map(chunk => ({
            ...chunk,
            score: cosineSimilarity(qEmbedding, chunk.embedding),
          }))
          .sort((a, b) => b.score - a.score)
          .slice(0, topK);

        return {
          context: ranked.map(chunk => ({
            source: chunk.source,
            excerpt: chunk.text.slice(0, 300),
          })),
        };
      } catch (embeddingError) {
        console.warn('Embedding search failed, falling back to text matching:', embeddingError);
        // Fall through to text matching
      }
    }
    
    // Fallback to simple text matching if no API key or embedding fails
    return {
      context: simpleTextMatch(question, chunks, topK),
    };
  } catch (error) {
    console.error('Error retrieving guidelines:', error);
    // Return empty context on error
    return { context: [] };
  }
}
