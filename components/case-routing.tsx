"use client";

import { useEffect, useState } from "react";
import { supportError, supportRpc } from "@/lib/support";
import { AreaCombobox } from "./area-combobox";
import type { AreaOption } from "@/shared/area-search";

export function CaseRouting({ id, scopeId, suggestedScopeId, onSaved }: {
  id: string;
  scopeId: string | null;
  suggestedScopeId?: string | null;
  onSaved: () => void;
}) {
  const [areas, setAreas] = useState<AreaOption[] | null>(null);
  const [destination, setDestination] = useState(!scopeId ? suggestedScopeId ?? "" : "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(!scopeId);
  useEffect(() => {
    if (!opened) return;
    let active = true;
    void supportRpc<AreaOption[]>("vv2_case_routing_areas", { p_request: id })
      .then((items) => { if (active) setAreas(items); })
      .catch((cause) => { if (active) setError(supportError(cause)); });
    return () => { active = false; };
  }, [id, opened]);

  const choices = areas?.filter(({ id }) => id !== scopeId) ?? null;
  const canSave = !busy && Boolean(choices?.some(({ id }) => id === destination)) && reason.trim().length >= 15;
  return (
    <details className="support-routing" open={!scopeId || undefined}
      onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary>{scopeId ? "Change service area" : "Assign service area"}</summary>
      <p>{scopeId
        ? "Changing the area ends existing staff assignments and file grants."
        : "Choose a service area so its support team can take this case."}</p>
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (!canSave) return;
        setBusy(true);
        setError("");
        try {
          await supportRpc("vv2_set_case_scope", { p_request: id, p_scope: destination, p_reason: reason });
          onSaved();
        } catch (cause) {
          setError(supportError(cause));
        } finally {
          setBusy(false);
        }
      }}>
        <AreaCombobox label="Service area" areas={choices} value={destination} onChange={setDestination} disabled={busy} />
        <label>
          Reason for area assignment
          <textarea value={reason} minLength={15} maxLength={500} disabled={busy} required
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <button className="support-secondary-button" disabled={!canSave}>
          {busy ? "Saving area…" : "Save service area"}
        </button>
      </form>
      {error && <p className="support-error" role="alert">{error}</p>}
    </details>
  );
}
