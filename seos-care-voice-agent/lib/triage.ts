export type Intake = {
  ageDays: number;                 // required
  feeding: "normal" | "reduced" | "poor" | "unknown";
  wetDiapersPerDay: number | null; // optional but recommended
  stoolColor: "normal" | "pale" | "unknown";
  tempC: number | null;
  behavior: "alert" | "sleepy" | "hard_to_wake" | "unknown";
  breathingTrouble: boolean;
  seizures: boolean;
  bluishColor: boolean;            // lips/face blue/gray
  vomiting: boolean;
  worsening: boolean;
};

export type TriageResult = {
  hasRedFlags: boolean;
  redFlags: string[];
  urgency: "emergency" | "urgent_today" | "routine";
  suggestedAction: string; // short banner message
};

export function triage(intake: Intake): TriageResult {
  const redFlags: string[] = [];

  // Age-based higher risk
  if (intake.ageDays < 1) redFlags.push("Jaundice in the first 24 hours can be urgent.");

  // Core danger signs
  if (intake.behavior === "hard_to_wake") redFlags.push("Baby is difficult to wake (lethargy).");
  if (intake.feeding === "poor") redFlags.push("Poor feeding.");
  if (intake.breathingTrouble) redFlags.push("Breathing difficulty.");
  if (intake.seizures) redFlags.push("Seizure-like activity.");
  if (intake.bluishColor) redFlags.push("Bluish/gray color (possible low oxygen).");
  if (intake.vomiting) redFlags.push("Repeated vomiting.");
  if (intake.worsening) redFlags.push("Symptoms are getting worse.");

  // Fever (infants)
  if (intake.tempC !== null && intake.tempC >= 38.0) redFlags.push("Fever (≥ 38.0°C).");

  // Dehydration proxy
  if (intake.wetDiapersPerDay !== null && intake.wetDiapersPerDay <= 3) {
    redFlags.push("Very low wet diapers (possible dehydration).");
  }

  const hasRedFlags = redFlags.length > 0;

  // Decide urgency
  let urgency: TriageResult["urgency"] = "routine";
  if (hasRedFlags) urgency = "emergency";
  else if (intake.feeding === "reduced" || (intake.wetDiapersPerDay !== null && intake.wetDiapersPerDay <= 5)) {
    urgency = "urgent_today";
  }

  const suggestedAction =
    urgency === "emergency"
      ? "Emergency warning signs present. Seek urgent care/ER now (or call local emergency number)."
      : urgency === "urgent_today"
        ? "Concerning symptoms. Contact your pediatrician today for same-day guidance."
        : "No emergency signs reported. Monitor closely and contact pediatrician for guidance.";

  return { hasRedFlags, redFlags, urgency, suggestedAction };
}
