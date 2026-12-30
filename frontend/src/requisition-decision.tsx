import { validateForm } from "./input-validation";
import { useState } from "react";

export function DecisionForm({busy, onDecide}: {
  busy: boolean; onDecide: (decision: "approved" | "denied", reason: string) => Promise<void>;
}) {
  const [decision, setDecision] = useState<"approved" | "denied">("approved");
  const [reason, setReason] = useState("");
  const [confirmedFinal, setConfirmedFinal] = useState(false);
  return (
    <form onSubmitCapture={validateForm} onSubmit={e => {
      e.preventDefault();
      if (!confirmedFinal || busy || !reason.trim()) return;
      setConfirmedFinal(false);
      void onDecide(decision, reason);
    }} className="staff-divider-form">
      <h3>Record one-time decision</h3>
      <div className="civic-radio-list" role="radiogroup" aria-label="Decision">
        <label>
          <input type="radio" name="decision" checked={decision === "approved"} disabled={busy} onChange={() => { setConfirmedFinal(false); setDecision("approved"); }} />
          Approve requisition
        </label>
        <label>
          <input type="radio" name="decision" checked={decision === "denied"} disabled={busy} onChange={() => { setConfirmedFinal(false); setDecision("denied"); }} />
          Deny requisition
        </label>
      </div>
      <label>Decision reason (required)
        <textarea value={reason} disabled={busy} onChange={e => { setConfirmedFinal(false); setReason(e.target.value); }} required maxLength={4000} />
      </label>
      <label style={{display: "flex", alignItems: "center", gap: 8, minHeight: 40}}>
        <input type="checkbox" disabled={busy} checked={confirmedFinal} onChange={e => setConfirmedFinal(e.target.checked)} required />
        I confirm this {decision === "approved" ? "approval" : "denial"} is final and auditable.
      </label>
      <button disabled={busy || !confirmedFinal || !reason.trim()}>
        {busy ? "Recording…" : decision === "approved" ? "Approve requisition" : "Deny requisition"}
      </button>
    </form>
  );
}
