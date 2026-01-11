import fs from "fs";
import path from "path";
import OpenAI from "openai";

if (!process.env.OPENAI_API_KEY) {
  console.error("❌ OPENAI_API_KEY not set");
  process.exit(1);
}

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const GUIDELINES_DIR = path.join(process.cwd(), "guidelines");
const OUT_FILE = path.join(process.cwd(), "lib", "guidelines.json");

async function run() {
  if (!fs.existsSync(GUIDELINES_DIR)) {
    console.error("❌ guidelines folder not found");
    process.exit(1);
  }

  const files = fs.readdirSync(GUIDELINES_DIR);
  if (files.length === 0) {
    console.error("❌ No guideline files found");
    process.exit(1);
  }

  const output: any[] = [];

  // Helper function to split text into chunks
  function splitIntoChunks(text: string, maxChunkSize: number = 500): string[] {
    const paragraphs = text.split(/\n\n+/);
    const chunks: string[] = [];
    let currentChunk = "";

    for (const paragraph of paragraphs) {
      if (currentChunk.length + paragraph.length > maxChunkSize && currentChunk.length > 0) {
        chunks.push(currentChunk.trim());
        currentChunk = paragraph;
      } else {
        currentChunk += (currentChunk ? "\n\n" : "") + paragraph;
      }
    }
    
    if (currentChunk.trim()) {
      chunks.push(currentChunk.trim());
    }

    return chunks;
  }

  for (const file of files) {
    if (!file.endsWith('.md')) continue;
    
    console.log(`Processing ${file}...`);
    const text = fs.readFileSync(path.join(GUIDELINES_DIR, file), "utf8");
    
    // Split into smaller chunks for better retrieval
    const chunks = splitIntoChunks(text, 500);
    
    console.log(`  Split into ${chunks.length} chunks`);

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      
      // Skip very short chunks
      if (chunk.length < 50) continue;

      const embedding = await client.embeddings.create({
        model: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
        input: chunk
      });

      output.push({
        source: `${file}${chunks.length > 1 ? ` (part ${i + 1})` : ''}`,
        text: chunk,
        embedding: embedding.data[0].embedding
      });
    }
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2));

  console.log("✅ Guidelines ingested successfully");
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
