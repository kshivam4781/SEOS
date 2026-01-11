import { NextResponse } from "next/server";

export async function POST() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "OPENAI_API_KEY missing" }, { status: 500 });
  }

  // Session config for Realtime speech-to-speech
  // GA endpoint: POST /v1/realtime/client_secrets :contentReference[oaicite:1]{index=1}
  const body = {
    session: {
      type: "realtime",
      model: "gpt-realtime",
      audio: { output: { voice: "marin" } }, // change voice if you want
    },
  };

  const r = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!r.ok) {
    const text = await r.text();
    return NextResponse.json(
      { error: "Failed to mint client secret", details: text },
      { status: 500 }
    );
  }

  const data = await r.json();
  // Typical response contains `value` which starts with "ek_..."
  return NextResponse.json({ value: data.value });
}
