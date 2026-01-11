"use client";

import React, { useMemo, useRef, useState } from "react";
import { z } from "zod";
import { RealtimeAgent, RealtimeSession } from "@openai/agents/realtime";

type RagContext = { source: string; excerpt: string };

export default function Home() {
  const [status, setStatus] = useState<"idle" | "connecting" | "connected" | "stopped">("idle");
  const [lastCitations, setLastCitations] = useState<RagContext[]>([]);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef<RealtimeSession | null>(null);

  const agent = useMemo(() => {
    return new RealtimeAgent({
      name: "SEOS Care Agent",
      instructions: `
You are SEOS Care Voice Agent for parents after a newborn jaundice (or similar risk) detection.

CRITICAL SAFETY RULES:
- You must be conservative and safe.
- If ANY red flags: difficulty waking, poor feeding, fever, blue lips, breathing trouble, seizures, dehydration, baby <24h old with jaundice, rapidly worsening symptoms -> advise urgent ER / emergency services immediately.
- Do not diagnose. Give guidance and encourage a licensed clinician evaluation when appropriate.
- Always cite the guideline excerpts returned by the "retrieve_guidelines" tool when you use them.
- Keep answers short and actionable (voice friendly).
      `.trim(),
      // Tool: RAG retrieval
      tools: [
        {
          name: "retrieve_guidelines",
          description: "Search local medical guideline excerpts and return top matches with citations.",
          parameters: z.object({
            question: z.string().min(3),
          }),
          execute: async ({ question }: { question: string }) => {
            const r = await fetch("/api/rag", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ question }),
            });

            if (!r.ok) {
              const t = await r.text();
              throw new Error(`RAG failed: ${t}`);
            }

            const data = (await r.json()) as { context: RagContext[] };
            setLastCitations(data.context ?? []);
            return data;
          },
        },
      ],
    });
  }, []);

  async function start() {
    setError(null);
    setStatus("connecting");

    try {
      // 1) Mint ephemeral client secret on backend
      const tokenRes = await fetch("/api/realtime-token", { method: "POST" });
      if (!tokenRes.ok) {
        const t = await tokenRes.text();
        throw new Error(`Token endpoint failed: ${t}`);
      }
      const { value } = (await tokenRes.json()) as { value: string };
      if (!value || !value.startsWith("ek_")) {
        throw new Error(`Bad token returned (expected ek_...): ${value}`);
      }

      // 2) Create session and connect (WebRTC in browser by default) :contentReference[oaicite:3]{index=3}
      const session = new RealtimeSession(agent);
      sessionRef.current = session;

      await session.connect({ apiKey: value });

      setStatus("connected");
    } catch (e: any) {
      setError(e?.message ?? String(e));
      setStatus("idle");
    }
  }

  async function stop() {
    try {
      await sessionRef.current?.disconnect?.();
    } catch {}
    sessionRef.current = null;
    setStatus("stopped");
  }

  return (
    <main style={{ fontFamily: "system-ui", padding: 24, maxWidth: 900 }}>
      <h1 style={{ marginBottom: 8 }}>SEOS Care Voice Agent</h1>
      <p style={{ marginTop: 0, color: "#555" }}>
        Click Start, allow microphone, then speak. The agent will use RAG tool calls for guideline-grounded guidance.
      </p>

      <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 16 }}>
        <button
          onClick={start}
          disabled={status === "connecting" || status === "connected"}
          style={{ padding: "10px 14px" }}
        >
          {status === "connecting" ? "Connecting..." : status === "connected" ? "Connected" : "Start Voice"}
        </button>

        <button onClick={stop} disabled={status !== "connected"} style={{ padding: "10px 14px" }}>
          Stop
        </button>

        <span style={{ color: "#333" }}>
          Status: <b>{status}</b>
        </span>
      </div>

      {error && (
        <pre style={{ marginTop: 16, padding: 12, background: "#fff3f3", border: "1px solid #ffd0d0" }}>
          {error}
        </pre>
      )}

      <section style={{ marginTop: 24 }}>
        <h2 style={{ marginBottom: 8 }}>Last citations (from RAG tool)</h2>
        {lastCitations.length === 0 ? (
          <p style={{ color: "#666" }}>No citations yet. Ask something so the agent calls retrieve_guidelines.</p>
        ) : (
          <ul>
            {lastCitations.map((c, i) => (
              <li key={i} style={{ marginBottom: 10 }}>
                <div>
                  <b>{c.source}</b>
                </div>
                <div style={{ color: "#444" }}>{c.excerpt}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section style={{ marginTop: 24 }}>
        <h2 style={{ marginBottom: 8 }}>Try saying</h2>
        <ul>
          <li>“SEOS detected jaundice. What should I do next?”</li>
          <li>“Baby looks more yellow and is sleepy — is that urgent?”</li>
          <li>“When should we go to the hospital for jaundice?”</li>
        </ul>
      </section>
    </main>
  );
}
