"use client";
import { useEffect, useState, type ReactNode } from "react";
import { supportRpc } from "@/lib/support";
export function PurposeAccess({
  id,
  kind,
  children,
  onChanged,
  routing,
}: {
  id: string;
  kind: "case" | "incident";
  children: ReactNode;
  onChanged?: () => void;
  routing?: ReactNode;
}) {
  const [granted, setGranted] = useState(false),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!granted) return;
    const timer = setTimeout(() => setGranted(false), 9 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [granted]);
  if (granted) return <>{children}</>;
  return (
    <section
      className={routing ? "support-welcome support-triage" : "support-welcome"}
      style={{ padding: 28, maxWidth: 650, margin: routing ? "0 auto" : "auto" }}
    >
      <p className="support-eyebrow">ACCOUNTABLE ACCESS</p>
      <h2>Open with a purpose.</h2>
      <p>
        Record why you need this {kind === "case" ? "conversation" : "incident"}
        . Access lasts up to ten minutes and appears in the audit log. Evidence
        still needs the owner’s permission.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await supportRpc("vv2_purpose_access", {
              p_id: id,
              p_kind: kind,
              p_reason: reason,
            });
            setGranted(true);
            onChanged?.();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
        style={{ display: "grid", gap: 12, textAlign: "left", width: "100%" }}
      >
        <label>
          Reason for access
          <textarea
            required
            minLength={15}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            style={{
              display: "block",
              width: "100%",
              padding: 12,
              border: "1px solid #ccc",
              borderRadius: 12,
              color: "#30253D",
            }}
          />
        </label>
        <button
          type="submit"
          className={kind === "case" ? "support-primary-button" : "tm-button"}
          disabled={busy}
        >
          {busy ? "Opening…" : "Open private workspace"}
        </button>
      </form>
      {routing}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
