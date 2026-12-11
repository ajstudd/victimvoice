"use client";

import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { supportRpc } from "@/lib/support";
import { workforceLabel, type OperatingScope } from "@/lib/workforce";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const areaTypes: Record<string, string> = {
  state: "State",
  city: "City",
  district: "District",
  service_area: "Service area",
  region: "Region",
};

type AccessChange = {
  user_id: string;
  display_name: string;
  role: string;
  area_id: string;
  area_name: string;
  change: "gain" | "lose";
};

type Action =
  | { kind: "add" }
  | { kind: "edit" | "delete" | "retire"; area: OperatingScope };

export function AdministrativeAreas({
  areas,
  canManage,
  onChange,
}: {
  areas: OperatingScope[];
  canManage: boolean;
  onChange: () => Promise<void>;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("city");
  const [parent, setParent] = useState("");
  const [changes, setChanges] = useState<AccessChange[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const actionButton = useRef<HTMLElement | null>(null);

  const byId = new Map(areas.map((area) => [area.id, area]));
  function ancestors(area: OperatingScope) {
    const path: OperatingScope[] = [];
    let parentId = area.parent_id;
    while (parentId && parentId !== area.id && path.length < 16) {
      const ancestor = byId.get(parentId);
      if (!ancestor) break;
      path.unshift(ancestor);
      parentId = ancestor.parent_id;
    }
    return path;
  }
  const paths = new Map(areas.map((area) => [area.id, ancestors(area)]));

  function open(next: Action) {
    const area = next.kind === "add" ? null : next.area;
    actionButton.current = document.activeElement as HTMLElement | null;
    setAction(next);
    setName(area?.name ?? "");
    setKind(area?.kind ?? "city");
    setParent(area?.parent_id ?? "");
    setChanges(null);
    setError("");
    setNotice("");
  }

  async function save(task: () => Promise<unknown>, message?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
      if (message) {
        setAction(null);
        setNotice(message);
        try {
          await onChange();
        } catch {
          setError("The area list could not be refreshed. Use Refresh to load it again.");
        }
      }
    } catch (cause) {
      setError((cause as Error).message);
      setChanges(null);
    } finally {
      setBusy(false);
    }
  }

  const selected = action && action.kind !== "add" ? action.area : null;
  const editing = action?.kind === "add" || action?.kind === "edit";
  const moving =
    !!selected && action?.kind === "edit" && parent !== (selected.parent_id ?? "");
  const title = {
    add: "Add an administrative area",
    edit: "Edit administrative area",
    delete: "Delete administrative area",
    retire: "Retire administrative area",
  };

  return (
    <section className="tm-panel tm-areas" aria-labelledby="tm-areas-heading">
      <div className="tm-panel-heading">
        <div>
          <h2 id="tm-areas-heading">Administrative areas</h2>
          <p>Staff permissions follow the area hierarchy.</p>
        </div>
        {canManage && (
          <button
            ref={addButton}
            className="tm-button"
            onClick={() => open({ kind: "add" })}
          >
            <Plus size={16} /> Add area
          </button>
        )}
      </div>
      {notice && <p className="tm-banner" role="status">{notice}</p>}
      {!action && error && <p className="tm-alert" role="alert">{error}</p>}
      {areas.length === 0 ? (
        <p className="tm-areas-empty">No administrative areas available.</p>
      ) : (
        <ul className="tm-area-list">
          {areas.map((area) => {
            const path = paths.get(area.id)?.map((item) => item.name).join(" / ");
            const activeChildren = areas.some(
              (child) => child.parent_id === area.id && !child.retired_at,
            );
            const typeLabel =
              area.kind === "country" ? "Country" : areaTypes[area.kind] ?? area.kind;
            return (
              <li key={area.id}>
                <div>
                  <strong>{area.name}</strong>
                  {area.retired_at && <span className="tm-area-retired">Retired</span>}
                  <p>
                    {typeLabel}
                    {path && <> · {path}</>}
                  </p>
                </div>
                {canManage && (
                  <div className="tm-actions">
                    {!area.retired_at && (
                      <button
                        className="tm-text-button"
                        aria-label={`Edit ${area.name}`}
                        onClick={() => open({ kind: "edit", area })}
                      >
                        Edit
                      </button>
                    )}
                    {area.can_delete ? (
                      <button
                        className="tm-text-button danger"
                        aria-label={`Delete ${area.name}`}
                        onClick={() => open({ kind: "delete", area })}
                      >
                        Delete
                      </button>
                    ) : (
                      area.parent_id && !area.retired_at && !activeChildren && (
                        <button
                          className="tm-text-button"
                          aria-label={`Retire ${area.name}`}
                          onClick={() => open({ kind: "retire", area })}
                        >
                          Retire
                        </button>
                      )
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canManage && (
        <Dialog
          open={!!action}
          onOpenChange={(open) => {
            if (!open && !busy) setAction(null);
          }}
        >
          {action && (
            <DialogContent
              className="tm-area-dialog"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                const previous = actionButton.current;
                (previous?.isConnected ? previous : addButton.current)?.focus();
              }}
            >
              <DialogHeader>
                <DialogTitle>{title[action.kind]}</DialogTitle>
                <DialogDescription>
                  {action.kind === "add" && "Choose a name, type and parent for the new area."}
                  {action.kind === "edit" && selected?.name}
                  {action.kind === "delete" && `Permanently delete ${selected?.name}. Its area-management audit events will be kept.`}
                  {action.kind === "retire" && `Retire ${selected?.name} to close it to new staff invitations, volunteer applications, support requests and case handovers. Existing work and response coverage stay active.`}
                </DialogDescription>
              </DialogHeader>
              {error && <p className="tm-alert" role="alert">{error}</p>}
              {editing ? (
                <form
                  className="tm-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const values = { p_name: name.trim(), p_kind: kind, p_parent: parent || null };
                    if (action.kind === "add") {
                      void save(() => supportRpc("vv2_create_scope", values), "Area created.");
                    } else if (selected) {
                      const area = { p_scope: selected.id, p_revision: selected.revision };
                      if (moving && changes === null) {
                        void save(async () => {
                          setChanges(await supportRpc<AccessChange[]>("vv2_preview_scope_move", {
                            ...area, p_parent: parent,
                          }));
                        });
                      } else {
                        void save(() => supportRpc("vv2_update_scope", {
                          ...values, ...area, p_reviewed_changes: changes,
                        }), "Area updated.");
                      }
                    }
                  }}
                >
                  <fieldset disabled={busy} className="tm-form">
                    <label>
                      Area name
                      <input required minLength={2} maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
                    </label>
                    {(!selected || selected.parent_id) && (
                      <>
                        <label>
                          Area type
                          <select value={kind} onChange={(event) => setKind(event.target.value)}>
                            {Object.entries(areaTypes).map(([value, label]) => (
                              <option key={value} value={value}>{label}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Parent area
                          <select
                            required
                            value={parent}
                            onChange={(event) => {
                              setParent(event.target.value);
                              setChanges(null);
                            }}
                          >
                            <option value="">Choose a parent area</option>
                            {areas.map((area) => {
                              const path = paths.get(area.id) ?? [];
                              if (area.retired_at || area.id === selected?.id ||
                                  path.some((item) => item.id === selected?.id)) return null;
                              return (
                                <option key={area.id} value={area.id}>
                                  {[...path, area].map((item) => item.name).join(" / ")}
                                </option>
                              );
                            })}
                          </select>
                        </label>
                      </>
                    )}
                  </fieldset>
                  {moving && changes !== null && (
                    <section className="tm-area-impact" aria-label="Staff scope changes" aria-live="polite">
                      <h3>Staff scope changes</h3>
                      {changes.length ? (
                        <ul>
                          {changes.map((change) => (
                            <li key={`${change.user_id}/${change.role}/${change.area_id}`}>
                              {change.display_name} ({workforceLabel(change.role)}) will {change.change} scope for {change.area_name}.
                            </li>
                          ))}
                        </ul>
                      ) : <p>Staff scope stays the same.</p>}
                    </section>
                  )}
                  <div className="tm-actions">
                    <button className="tm-button" disabled={busy || name.trim().length < 2}>
                      {action.kind === "add" ? "Create area" : moving && changes === null ? "Review access changes" : "Save area"}
                    </button>
                    <button type="button" className="tm-button tm-button-secondary" disabled={busy} onClick={() => setAction(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : selected && (
                <div className="tm-actions">
                  <button
                    className="tm-button tm-button-secondary"
                    disabled={busy}
                    onClick={() => setAction(null)}
                  >
                    Cancel
                  </button>
                  <button
                    className="tm-button"
                    disabled={busy}
                    onClick={() => {
                      const retire = action.kind === "retire";
                      void save(() => supportRpc("vv2_remove_scope", {
                        p_scope: selected.id, p_revision: selected.revision, p_retire: retire,
                      }), retire ? "Area retired." : "Area deleted.");
                    }}
                  >
                    {action.kind === "retire" ? "Retire area" : "Delete area"}
                  </button>
                </div>
              )}
            </DialogContent>
          )}
        </Dialog>
      )}
    </section>
  );
}
