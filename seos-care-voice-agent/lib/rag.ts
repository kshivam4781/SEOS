import fs from "fs";
import path from "path";
import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const GUIDELINES_FILE = path.join(process.cwd(), "lib", "guidelines.json");

type Chunk = {
  source: string;
  text: string;
  embedding: number[];
};

let cachedChunks: Chunk[] | null = null;

function cosineSimilarity(a: number[], b: number[]) {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function loadChunks() {
  if (!cachedChunks) {
    cachedChunks = JSON.parse(fs.readFileSync(GUIDELINES_FILE, "utf8"));
  }
  return cachedChunks;
}

export async function retrieveGuidelines(query: string, topK = 3) {
  const chunks = await loadChunks();

  const emb = await client.embeddings.create({
    model: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
    input: query
  });

  const qEmbedding = emb.data[0].embedding;

  const ranked = chunks
    .map(chunk => ({
      ...chunk,
      score: cosineSimilarity(qEmbedding, chunk.embedding)
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return ranked;
}
