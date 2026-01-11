"use client";

import React from "react";
import type { Intake } from "@/lib/triage";

type Props = {
  value: Intake;
  onChange: (next: Intake) => void;
};

export function IntakeForm({ value, onChange }: Props) {
  function set<K extends keyof Intake>(k: K, v: Intake[K]) {
    onChange({ ...value, [k]: v });
  }

  return (
    <div style={{ border: "1px solid #ddd", padding: 12, borderRadius: 10 }}>
      <h3 style={{ marginTop: 0 }}>Quick intake (required before advice)</h3>

      <label style={{ display: "block", marginBottom: 8 }}>
        Baby age (days) <b style={{ color: "crimson" }}>*</b>
        <input
          type="number"
          min={0}
          value={value.ageDays}
          onChange={(e) => set("ageDays", Number(e.target.value))}
          style={{ display: "block", width: 180, padding: 6, marginTop: 4 }}
        />
      </label>

      <label style={{ display: "block", marginBottom: 8 }}>
        Feeding
        <select
          value={value.feeding}
          onChange={(e) => set("feeding", e.target.value as any)}
          style={{ display: "block", width: 240, padding: 6, marginTop: 4 }}
        >
          <option value="normal">Normal</option>
          <option value="reduced">Reduced</option>
          <option value="poor">Poor</option>
          <option value="unknown">Not sure</option>
        </select>
      </label>

      <label style={{ display: "block", marginBottom: 8 }}>
        Wet diapers per day (approx)
        <input
          type="number"
          min={0}
          value={value.wetDiapersPerDay ?? ""}
          placeholder="optional"
          onChange={(e) => set("wetDiapersPerDay", e.target.value === "" ? null : Number(e.target.value))}
          style={{ display: "block", width: 180, padding: 6, marginTop: 4 }}
        />
      </label>

      <label style={{ display: "block", marginBottom: 8 }}>
        Stool color
        <select
          value={value.stoolColor}
          onChange={(e) => set("stoolColor", e.target.value as any)}
          style={{ display: "block", width: 240, padding: 6, marginTop: 4 }}
        >
          <option value="normal">Normal</option>
          <option value="pale">Very pale / clay-colored</option>
          <option value="unknown">Not sure</option>
        </select>
      </label>

      <label style={{ display: "block", marginBottom: 8 }}>
        Temperature (°C)
        <input
          type="number"
          step="0.1"
          value={value.tempC ?? ""}
          placeholder="optional"
          onChange={(e) => set("tempC", e.target.value === "" ? null : Number(e.target.value))}
          style={{ display: "block", width: 180, padding: 6, marginTop: 4 }}
        />
      </label>

      <label style={{ display: "block", marginBottom: 8 }}>
        Behavior
        <select
          value={value.behavior}
          onChange={(e) => set("behavior", e.target.value as any)}
          style={{ display: "block", width: 240, padding: 6, marginTop: 4 }}
        >
          <option value="alert">Alert / normal</option>
          <option value="sleepy">Sleepier than usual</option>
          <option value="hard_to_wake">Hard to wake</option>
          <option value="unknown">Not sure</option>
        </select>
      </label>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
        <label><input type="checkbox" checked={value.breathingTrouble} onChange={(e) => set("breathingTrouble", e.target.checked)} /> Breathing trouble</label>
        <label><input type="checkbox" checked={value.seizures} onChange={(e) => set("seizures", e.target.checked)} /> Seizure-like activity</label>
        <label><input type="checkbox" checked={value.bluishColor} onChange={(e) => set("bluishColor", e.target.checked)} /> Blue/gray lips or face</label>
        <label><input type="checkbox" checked={value.vomiting} onChange={(e) => set("vomiting", e.target.checked)} /> Repeated vomiting</label>
        <label><input type="checkbox" checked={value.worsening} onChange={(e) => set("worsening", e.target.checked)} /> Symptoms worsening</label>
      </div>
    </div>
  );
}
