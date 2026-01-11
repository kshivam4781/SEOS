import { NextResponse } from "next/server";
import { retrieveGuidelines } from "../../../lib/rag";

export async function POST(req: Request) {
  const { question } = await req.json();

  if (!question) {
    return NextResponse.json({ error: "Missing question" }, { status: 400 });
  }

  const results = await retrieveGuidelines(question);

  return NextResponse.json({
    context: results.map(r => ({
      source: r.source,
      excerpt: r.text.slice(0, 300)
    }))
  });
}
