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
  | { kind: "edit" | "delete" | "retire" | "reactivate" | "intake"; area: OperatingScope };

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
  const [query, setQuery] = useState("");
  const [support, setSupport] = useState(false);
  const [volunteer, setVolunteer] = useState(false);
  const [source, setSource] = useState("");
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
  const visible = areas.filter((area) =>
    [...(paths.get(area.id) ?? []), area].some(({ name }) =>
      name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));

  function open(next: Action) {
    const area = next.kind === "add" ? null : next.area;
    actionButton.current = document.activeElement as HTMLElement | null;
    setAction(next);
    setName(area?.name ?? "");
    setKind(area?.kind ?? "city");
    setParent(area?.parent_id ?? "");
    setSupport(area?.accept_applications === true);
    setVolunteer(area?.accept_volunteers === true);
    setSource("");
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
    reactivate: "Reactivate administrative area",
    intake: "App availability",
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
      {areas.length > 0 && (
        <div style={{ padding: "0 24px 16px" }} className="tm-form">
          <label className="tm-field">
            <span>Search areas</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
        </div>
      )}
      {visible.length === 0 ? (
        <p className="tm-areas-empty">{areas.length ? "No areas match your search." : "No administrative areas available."}</p>
      ) : (
        <ul className="tm-area-list">
          {visible.map((area) => {
            const path = paths.get(area.id)?.map((item) => item.name).join(" / ");
            const isIndiaRoot = area.id === "india";
            const activeChildren = areas.some(
              (child) => child.parent_id === area.id && !child.retired_at,
            );
            const typeLabel = area.kind === "country"
              ? (isIndiaRoot ? "Country root" : "Country")
              : areaTypes[area.kind] ?? area.kind;
            return (
              <li key={area.id}>
                <div>
                  <strong>{area.name}</strong>
                  {area.retired_at && <span className="tm-area-retired">Retired</span>}
                  <p>
                    {typeLabel}
                    {path && <> · {path}</>}
                    {!area.retired_at && area.accept_applications && <> · Support intake</>}
                    {!area.retired_at && area.accept_volunteers && <> · Volunteer applications</>}
                  </p>
                </div>
                {canManage && (
                  <div className="tm-actions">
                    {!isIndiaRoot && !area.retired_at && (
                      <button
                        className="tm-text-button"
                        aria-label={`Edit ${area.name}`}
                        onClick={() => open({ kind: "edit", area })}
                      >
                        Edit
                      </button>
                    )}
                    {!area.retired_at && (
                      <button className="tm-text-button" aria-label={`App availability for ${area.name}`}
                        onClick={() => open({ kind: "intake", area })}>App availability</button>
                    )}
                    {area.can_delete && (
                      <button
                        className="tm-text-button danger"
                        aria-label={`Delete ${area.name}`}
                        onClick={() => open({ kind: "delete", area })}
                      >
                        Delete
                      </button>
                    )}
                    {area.parent_id && !area.retired_at && !activeChildren && (
                        <button
                          className="tm-text-button"
                          aria-label={`Retire ${area.name}`}
                          onClick={() => open({ kind: "retire", area })}
                        >
                          Retire
                        </button>
                    )}
                    {area.retired_at && (
                      <button className="tm-text-button" aria-label={`Reactivate ${area.name}`}
                        disabled={(paths.get(area.id) ?? []).some((ancestor) => ancestor.retired_at)}
                        title={(paths.get(area.id) ?? []).some((ancestor) => ancestor.retired_at) ? "Reactivate the parent area first" : undefined}
                        onClick={() => open({ kind: "reactivate", area })}>Reactivate</button>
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
                  {action.kind === "retire" && `Retire ${selected?.name} to close it to new intake, staff invitations, case handovers and emergency routing. Existing records are kept.`}
                  {action.kind === "reactivate" && `Restore ${selected?.name} using its saved intake settings. Reactivate retired child areas individually.`}
                  {action.kind === "intake" && `Choose how people can select ${selected?.name} in the app.`}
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
              ) : action.kind === "intake" && selected ? (
                <form className="tm-form" onSubmit={(event) => {
                  event.preventDefault();
                  void save(() => supportRpc("vv2_configure_scope_intake", {
                    p_scope: selected.id,
                    p_revision: selected.revision,
                    p_support: support,
                    p_volunteer: volunteer,
                    p_response_source: source.trim() || null,
                  }), "App availability updated.");
                }}>
                  <label className="tm-check">
                    <input type="checkbox" checked={support} disabled={busy} onChange={(event) => setSupport(event.target.checked)} />
                    Accept new support requests
                  </label>
                  <label className="tm-check">
                    <input type="checkbox" checked={volunteer} disabled={busy} onChange={(event) => setVolunteer(event.target.checked)} />
                    Accept volunteer applications
                  </label>
                  {volunteer && !selected.response_region && (
                    <>
                      <label className="tm-field">
                        <span>Official area website</span>
                        <input type="url" required placeholder="https://" value={source} onChange={(event) => setSource(event.target.value)} maxLength={500} disabled={busy} />
                      </label>
                      <p>Set up reviewed boundaries in Emergency Desk to enable emergency routing for this area.</p>
                    </>
                  )}
                  <div className="tm-actions">
                    <button className="tm-button" disabled={busy}>Save app availability</button>
                    <button type="button" className="tm-button tm-button-secondary" disabled={busy} onClick={() => setAction(null)}>Cancel</button>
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
                      if (action.kind === "reactivate") {
                        void save(() => supportRpc("vv2_reactivate_scope", {
                          p_scope: selected.id, p_revision: selected.revision,
                        }), "Area reactivated.");
                        return;
                      }
                      const retire = action.kind === "retire";
                      void save(() => supportRpc("vv2_remove_scope", {
                        p_scope: selected.id, p_revision: selected.revision, p_retire: retire,
                      }), retire ? "Area retired." : "Area deleted.");
                    }}
                  >
                    {action.kind === "reactivate" ? "Reactivate area" : action.kind === "retire" ? "Retire area" : "Delete area"}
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
