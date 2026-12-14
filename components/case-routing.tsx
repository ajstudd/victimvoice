"use client";

import { useEffect, useState } from "react";
import { supportError, supportRpc } from "@/lib/support";
import { searchAreas, type AreaOption } from "@/shared/area-search";

export function CaseRouting({ id, scopeId, onSaved }: {
  id: string;
  scopeId: string | null;
  onSaved: () => void;
}) {
  const [areas, setAreas] = useState<AreaOption[] | null>(null);
  const [query, setQuery] = useState("");
  const [destination, setDestination] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void supportRpc<AreaOption[]>("vv2_case_routing_areas", { p_request: id })
      .then((items) => { if (active) setAreas(items); })
      .catch((cause) => { if (active) setError(supportError(cause)); });
    return () => { active = false; };
  }, [id]);

  const choices = searchAreas(areas ?? [], query).filter(({ id }) => id !== scopeId);
  return (
    <details className="support-routing" open={!scopeId || undefined}>
      <summary>{scopeId ? "Change service area" : "Assign service area"}</summary>
      <p>{scopeId
        ? "Changing the area ends existing staff assignments and file grants."
        : "Choose a service area so its support team can take this case."}</p>
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !destination || reason.trim().length < 15) return;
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
        <label>
          Search service areas
          <input type="search" value={query} disabled={busy || !areas}
            onChange={(event) => { setQuery(event.target.value); setDestination(""); }} />
        </label>
        <label>
          Service area
          <select value={destination} disabled={busy || !choices.length} required
            onChange={(event) => setDestination(event.target.value)}>
            <option value="">{areas ? (choices.length ? "Choose area" : "No matching areas") : "Loading areas…"}</option>
            {choices.map((area) => (
              <option key={area.id} value={area.id}>
                {area.detail ? `${area.detail} / ${area.name}` : area.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reason for area assignment
          <textarea value={reason} minLength={15} maxLength={500} disabled={busy} required
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <button className="support-secondary-button" disabled={busy || !destination || reason.trim().length < 15}>
          {busy ? "Saving area…" : "Save service area"}
        </button>
      </form>
      {error && <p className="support-error" role="alert">{error}</p>}
    </details>
  );
}
