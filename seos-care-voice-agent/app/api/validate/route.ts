import { NextResponse } from "next/server";
import OpenAI from "openai";

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "OPENAI_API_KEY missing" }, { status: 500 });

  const { draftAdvice } = await req.json();
  if (!draftAdvice || typeof draftAdvice !== "string") {
    return NextResponse.json({ error: "draftAdvice required" }, { status: 400 });
  }

  const client = new OpenAI({ apiKey });
  const model = process.env.OPENAI_VALIDATE_MODEL || "gpt-4.1-mini";

  // Simple safety gate: flag dosing, thresholds, definitive dx, emergency instructions beyond "call local emergency number"
  const system = `
You are a medical-safety validator for a parent-facing newborn guidance assistant.
Rules:
- Must NOT include medication dosing, exact bilirubin thresholds, or definitive diagnosis.
- Must include "not medical advice" and encourage contacting pediatrician.
- If red flags are present, must advise urgent care/ER and call local emergency number.
Return strict JSON with:
{ "ok": boolean, "issues": string[], "saferRewrite": string }
If ok=true, saferRewrite can be same as input or lightly improved.
`.trim();

  const resp = await client.chat.completions.create({
    model,
    temperature: 0,
    messages: [
      { role: "system", content: system },
      { role: "user", content: draftAdvice }
    ],
    response_format: { type: "json_object" }
  });

  const content = resp.choices[0]?.message?.content || "{}";
  return NextResponse.json(JSON.parse(content));
}
