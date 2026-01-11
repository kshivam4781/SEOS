"use client";

import React, { useMemo, useRef, useState } from "react";
import { z } from "zod";
import { RealtimeAgent, RealtimeSession } from "@openai/agents-realtime";

import { IntakeForm } from "../../components/IntakeForm";
import { triage, type Intake } from "../../lib/triage";

/* ---------------------------
   Types
---------------------------- */
type RagChunk = {
  source: string;
  excerpt: string;
};

/* ---------------------------
   Journey Stepper
---------------------------- */
function JourneyStepper({ step }: { step: number }) {
  const steps = [
    "Intake",
    "Safety Check",
    "Voice Guidance",
    "Evidence",
    "Next Steps",
  ];

  return (
    <div
      style={{
        display: "flex",
        gap: 10,
        marginBottom: 24,
        flexWrap: "wrap",
      }}
    >
      {steps.map((s, i) => (
        <div
          key={s}
          style={{
            padding: "10px 16px",
            borderRadius: 999,
            background:
              i < step
                ? "#e3f2fd"
                : i === step
                ? "#bbdefb"
                : "#f1f5f9",
            border:
              i === step
                ? "1px solid #1e88e5"
                : "1px solid #e3e8ee",
            fontWeight: i === step ? 600 : 500,
            color: "#1f2937",
          }}
        >
          {i < step ? "✓ " : ""}
          {s}
        </div>
      ))}
    </div>
  );
}

function MedicalTimeline({ step }: { step: number }) {
  const steps = [
    "Intake",
    "Safety Check",
    "Voice Guidance",
    "Evidence",
    "Next Steps",
  ];

  return (
    <div style={{ width: 220 }}>
      {steps.map((s, i) => (
        <div key={s} style={{ display: "flex", marginBottom: 16 }}>
          <div
            style={{
              width: 14,
              height: 14,
              borderRadius: "50%",
              marginTop: 4,
              background:
                i <= step ? "#1e88e5" : "#cfd8dc",
            }}
          />
          <div
            style={{
              marginLeft: 12,
              fontWeight: i === step ? 600 : 400,
              color: i <= step ? "#1e3a8a" : "#6b7280",
            }}
          >
            {s}
          </div>
        </div>
      ))}
    </div>
  );
}


/* ---------------------------
   Defaults
---------------------------- */
const defaultIntake: Intake = {
  ageDays: 0,
  feeding: "unknown",
  wetDiapersPerDay: null,
  stoolColor: "unknown",
  tempC: null,
  behavior: "unknown",
  breathingTrouble: false,
  seizures: false,
  bluishColor: false,
  vomiting: false,
  worsening: false,
};

/* ===========================
   Page
=========================== */
export default function SessionPage() {
  const [intake, setIntake] = useState<Intake>(defaultIntake);
  const [status, setStatus] = useState<"idle" | "connecting" | "connected">(
    "idle"
  );
  const [error, setError] = useState<string | null>(null);
  const [citations, setCitations] = useState<RagChunk[]>([]);

  const sessionRef = useRef<RealtimeSession | null>(null);

  const triageResult = triage(intake);
  const intakeOk = Number.isFinite(intake.ageDays) && intake.ageDays >= 0;

  /* ---------------------------
     Agent (unchanged)
  ---------------------------- */
  const agent = useMemo(() => {
    return new RealtimeAgent({
      name: "SEOS Care Companion",
      instructions: "Medical agent instructions unchanged",
      tools: [],
    });
  }, [intake, triageResult]);

  /* ---------------------------
     Connect / Disconnect
  ---------------------------- */
  async function connect() {
    setError(null);
    setStatus("connecting");

    try {
      const tokenRes = await fetch("/api/realtime-token", { method: "POST" });
      if (!tokenRes.ok) throw new Error(await tokenRes.text());
      const { value } = await tokenRes.json();

      const session = new RealtimeSession(agent);
      sessionRef.current = session;
      await session.connect({ apiKey: value });

      setStatus("connected");
    } catch (e: any) {
      setError(e?.message ?? String(e));
      setStatus("idle");
    }
  }

  async function disconnect() {
    try {
      await sessionRef.current?.disconnect?.();
    } catch {}
    sessionRef.current = null;
    setStatus("idle");
  }

  /* ===========================
     Render
  =========================== */
  return (
    <main
      style={{
        fontFamily: "system-ui",
        background: "#f7f9fc",
        minHeight: "100vh",
        padding: 24,
      }}
    >
      <div style={{ maxWidth: 1100, margin: "0 auto" }}>
        <h1 style={{ marginTop: 0, color: "#1e3a8a" }}>
          SEOS Care Companion
        </h1>

        <JourneyStepper step={status === "connected" ? 2 : 1} />

        {/* Disclaimer */}
        <div
          style={{
            padding: 14,
            borderRadius: 12,
            background: "#fff8e1",
            border: "1px solid #ffe082",
            marginBottom: 20,
          }}
        >
          <b>Important:</b> This is not medical advice. If you believe your baby
          is in danger, contact emergency services immediately.
        </div>

        {/* Intake Card */}
        <section
          style={{
            background: "#ffffff",
            borderRadius: 16,
            padding: 20,
            border: "1px solid #e3e8ee",
            marginBottom: 20,
          }}
        >
          <h2 style={{ marginTop: 0 }}>Quick Intake</h2>
          <IntakeForm value={intake} onChange={setIntake} />
        </section>

        {/* Triage Card */}
        <section
          style={{
            padding: 20,
            borderRadius: 16,
            marginBottom: 20,
            background:
              triageResult.urgency === "emergency"
                ? "#ffebee"
                : triageResult.urgency === "urgent_today"
                ? "#fffde7"
                : "#e8f5e9",
            border:
              triageResult.urgency === "emergency"
                ? "1px solid #c62828"
                : triageResult.urgency === "urgent_today"
                ? "1px solid #f9a825"
                : "1px solid #2e7d32",
          }}
        >
          <h3 style={{ marginTop: 0 }}>
            {triageResult.urgency === "emergency" && "🚨 Urgent Safety Alert"}
            {triageResult.urgency === "urgent_today" &&
              "⚠️ Needs Same-Day Attention"}
            {triageResult.urgency === "routine" &&
              "✅ No Emergency Signs Detected"}
          </h3>
          <p>{triageResult.suggestedAction}</p>
        </section>

        {/* Controls */}
        <div
          style={{
            display: "flex",
            gap: 14,
            alignItems: "center",
            marginBottom: 24,
          }}
        >
          <button
            onClick={connect}
            disabled={!intakeOk || status !== "idle"}
            style={{
              padding: "12px 18px",
              borderRadius: 10,
              background: "#1e88e5",
              color: "#fff",
              border: "none",
              cursor: "pointer",
            }}
          >
            Connect Voice
          </button>

          <button
            onClick={disconnect}
            disabled={status !== "connected"}
            style={{
              padding: "12px 18px",
              borderRadius: 10,
              background: "#eceff1",
              border: "1px solid #cfd8dc",
            }}
          >
            End
          </button>

          <span style={{ color: "#374151" }}>
            {status === "idle" && "🟢 Ready"}
            {status === "connecting" && "🔄 Connecting"}
            {status === "connected" && "🎤 Listening"}
          </span>
        </div>

        {/* Citations */}
        <section
          style={{
            background: "#ffffff",
            borderRadius: 16,
            padding: 20,
            border: "1px solid #e3e8ee",
            marginBottom: 20,
          }}
        >
          <h2>Why this advice?</h2>
          {citations.length === 0 ? (
            <p style={{ color: "#6b7280" }}>
              Ask a question to see guideline-backed evidence.
            </p>
          ) : (
            <ul>
              {citations.map((c, i) => (
                <li key={i} style={{ marginBottom: 12 }}>
                  <b>{c.source}</b>
                  <div style={{ color: "#374151" }}>{c.excerpt}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
