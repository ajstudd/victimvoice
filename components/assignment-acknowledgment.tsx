"use client";

import { useState } from "react";
import Link from "next/link";
import { supportError, supportRpc, type PendingAssignment } from "@/lib/support";

export function AssignmentAcknowledgment({ id, assignment, onAcknowledged }: {
  id: string;
  assignment: PendingAssignment;
  onAcknowledged: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <section className="support-welcome support-acknowledgment" aria-labelledby="acknowledgment-heading">
      <p className="support-eyebrow">Case #{id.slice(0, 8).toUpperCase()}</p>
      <h2 id="acknowledgment-heading">Acknowledge assignment</h2>
      <dl>
        <div>
          <dt>Assigned by</dt>
          <dd>{assignment.assigned_by}</dd>
        </div>
        <div>
          <dt>Acknowledge by</dt>
          <dd><time dateTime={assignment.acknowledge_by}>
            {new Date(assignment.acknowledge_by).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
          </time></dd>
        </div>
      </dl>
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (!confirmed || busy) return;
        setBusy(true);
        setError("");
        try {
          await supportRpc("vv_accept_case", { p_request_id: id, p_no_conflict: confirmed });
          onAcknowledged();
        } catch (cause) {
          setError(supportError(cause));
        } finally {
          setBusy(false);
        }
      }}>
        <label>
          <input type="checkbox" checked={confirmed} disabled={busy} required
            onChange={(event) => setConfirmed(event.target.checked)} />
          I can take this case without a conflict of interest.
        </label>
        {error && <p className="support-error" role="alert">{error}</p>}
        <button className="support-primary-button" disabled={!confirmed || busy}>
          {busy ? "Acknowledging…" : "Acknowledge & open chat"}
        </button>
        <Link className="support-text-button" href="/admin/dashboard">Back to inbox</Link>
      </form>
    </section>
  );
}
