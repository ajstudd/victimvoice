"use client";
import { BrandMark } from "@/components/brand-mark";
import { PurposeAccess } from "./purpose-access";
import { CaseRouting } from "./case-routing";
import { workforceLabel, type WorkforceContext } from "@/lib/workforce";
import { StaffMfa } from "@/components/staff-mfa";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { AssignmentAcknowledgment } from "./assignment-acknowledgment";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Search,
  Shield,
  Inbox,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  LogOut,
  MessageSquare,
  Paperclip,
  NotebookPen,
  History,
  UserRoundPlus,
  UsersRound,
  LockKeyhole,
  ArrowUpRight,
} from "lucide-react";
import { useAdminAuth } from "@/hooks/useAdminAuth";
import { getSupabase, isSupabaseConfigured, signOut } from "@/lib/supabase";
import {
  CaseActivity,
  CaseSummary,
  StaffMember,
  StaffRole,
  getActivity,
  getCase,
  listCases,
  staffRole,
  supportError,
  supportRpc,
} from "@/lib/support";
import { timeAgo } from "@/shared/support-copy";
import { Comments } from "@/components/comments";
import { EvidencePanel } from "@/components/evidence-panel";
import { useConversationSync } from "@/hooks/useConversationSync";

const statusName = (value: string) =>
  ({
    pending: "Needs response",
    in_progress: "In progress",
    resolved: "Resolved",
    closed: "Closed",
  })[value] || value;
export function SupportWorkspace() {
  const [scope, setScope] = useState("opening");
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const {
      data: { subscription },
    } = getSupabase().auth.onAuthStateChange((_event, session) => {
      setScope(session?.user.id || "signed-out");
    });
    return () => subscription.unsubscribe();
  }, []);
  return (
    <Suspense
      fallback={<main className="support-app">Loading support workspace…</main>}
    >
      <StaffMfa key={scope}>
        <WorkspaceSession />
      </StaffMfa>
    </Suspense>
  );
}
function WorkspaceSession() {
  const allowed = useAdminAuth();
  const params = useSearchParams();
  const router = useRouter();
  const selectedId = params.get("id");
  const [role, setRole] = useState<StaffRole>("none");
  const [identity, setIdentity] = useState<{
    name: string;
    role: string;
    areas: string;
    watermark: string;
  } | null>(null);
  const [rows, setRows] = useState<CaseSummary[]>([]);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [privateView, setPrivateView] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const hide = () => setPrivateView(true);
    const show = () => setPrivateView(document.hidden);
    window.addEventListener("blur", hide);
    window.addEventListener("focus", show);
    document.addEventListener("visibilitychange", show);
    return () => {
      window.removeEventListener("blur", hide);
      window.removeEventListener("focus", show);
      document.removeEventListener("visibilitychange", show);
    };
  }, []);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    Promise.all([
      staffRole(),
      getSupabase().auth.getUser(),
      supportRpc<WorkforceContext>("vv2_context"),
    ])
      .then(([value, user, context]) => {
        if (!active) return;
        setRole(value);
        const account = user.data.user;
        const accountName =
          account?.user_metadata.full_name || account?.user_metadata.name;
        const name =
          context.role === "superadmin"
            ? (typeof accountName === "string" && accountName.trim()) ||
              account?.email || context.display_name
            : context.display_name;
        const areas = Array.from(
          new Set(context.memberships.map((membership) => membership.scope_name)),
        );
        const roleLabel = workforceLabel(context.role);
        setIdentity({
          name,
          role: roleLabel,
          areas:
            context.role === "superadmin"
              ? "All regions"
              : areas.join(", ") || "Area unassigned",
          watermark: `${roleLabel} · ${account?.id.slice(0, 8) || "session"}`,
        });
      })
      .catch((e) => {
        if (active) setError(supportError(e));
      });
    return () => {
      active = false;
    };
  }, [allowed, revision]);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    let fetching = false;
    setLoading(true);
    const load = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const data = await listCases(page, status, term);
        if (active) {
          setRows(data);
          setError("");
        }
      } catch (e) {
        if (active) setError(supportError(e));
      } finally {
        fetching = false;
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => {
      if (!document.hidden && role === "case_worker") void load();
    }, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [allowed, page, status, term, revision, role]);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  const [routingNotice, setRoutingNotice] = useState("");
  const areaSaved = () => {
    setRoutingNotice("Service area saved.");
    router.replace("/admin/dashboard");
    refresh();
  };
  const listedCase = rows.find((r) => r.id === selectedId);
  const [linkedCase, setLinkedCase] = useState<{ id: string; row: CaseSummary | null } | null>(null);
  useEffect(() => {
    if (!allowed || !selectedId || listedCase) return;
    let active = true;
    void listCases(0, "", selectedId)
      .then((data) => {
        if (active) setLinkedCase({ id: selectedId, row: data.find((r) => r.id === selectedId) ?? null });
      })
      .catch(() => { if (active) setLinkedCase({ id: selectedId, row: null }); });
    return () => { active = false; };
  }, [allowed, selectedId, listedCase, revision]);
  const selectedCase = listedCase ?? (linkedCase?.id === selectedId ? linkedCase?.row : null);
  const pendingAssignment = selectedCase?.pending_assignment;
  function acknowledged(id: string) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, pending_assignment: null } : row));
    setLinkedCase((current) => current?.id === id && current.row
      ? { id, row: { ...current.row, pending_assignment: null } }
      : current);
    refresh();
  }
  const select = (id: string) => {
    setRoutingNotice("");
    router.replace(`/admin/dashboard?id=${encodeURIComponent(id)}`);
  };
  if (!allowed) return null;
  return (
    <main className="support-app">
      <header className="support-topbar">
        <Link className="support-brand" href="/admin">
          <span>
            <BrandMark size={30} />
          </span>
          <strong>
            Victim Voice<small>SUPPORT WORKSPACE</small>
          </strong>
        </Link>
        <div className="support-session">
          {identity && (
            <>
              <strong>{identity.name}</strong>
              <span>{identity.role} · {identity.areas}</span>
            </>
          )}
        </div>
        <div className="support-topbar-right">
          {role === "admin" && (
            <>
              <Link
                className="support-secondary-button"
                href="/admin/emergency"
              >
                Emergency desk
              </Link>
              <Link className="support-secondary-button" href="/admin/team">
                <UserRoundPlus size={16} /> Team & access
              </Link>
            </>
          )}
          <button
            className="support-icon-button"
            aria-label="Sign out"
            onClick={async () => {
              await signOut();
              router.replace("/admin/login");
            }}
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>
      <div className="support-private-notice">
        <LockKeyhole size={14} /> A private place to help. Open only the cases
        you need. Contact details stay outside this workspace.
        <span>Access is recorded</span>
      </div>
      <div
        className={`support-layout ${selectedId ? "has-selected-case" : ""}`}
        style={{ visibility: privateView ? "hidden" : "visible" }}
      >
        <aside className="support-inbox" aria-label="Support inbox">
          <div className="support-inbox-heading">
            <div>
              <p className="support-eyebrow">
                {role !== "admin" ? "Assigned to you" : "Case queue"}
              </p>
              <h1>Support inbox</h1>
            </div>
            <button
              className="support-icon-button"
              onClick={refresh}
              aria-label="Refresh case queue"
            >
              <RefreshCw size={17} />
            </button>
          </div>
          <Link className="support-secondary-button support-inbox-team" href="/admin/team">
            <UsersRound size={17} aria-hidden="true" />
            <span className="flex-1">Team & assignments</span>
            <ChevronRight size={15} aria-hidden="true" />
          </Link>
          <label className="support-search">
            <Search size={16} />
            <input
              aria-label="Search cases"
              placeholder="Search reference or summary"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div
            className="support-filter-chips"
            role="radiogroup"
            aria-label="Show cases"
          >
            {(
              [
                ["", "All"],
                ["pending", "Needs response"],
                ["in_progress", "In progress"],
                ["resolved", "Resolved"],
                ["closed", "Closed"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={label}
                role="radio"
                aria-checked={status === value}
                onClick={() => {
                  setStatus(value);
                  setPage(0);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="support-case-list">
            {loading ? (
              <p className="support-loading" role="status">
                Opening the queue…
              </p>
            ) : rows.length ? (
              rows.map((row) => (
                <button
                  className={`support-case-row ${row.pending_assignment ? "is-pending-assignment" : ""} ${selectedId === row.id ? "is-selected" : ""}`}
                  key={row.id}
                  onClick={() => select(row.id)}
                  aria-current={selectedId === row.id ? "true" : undefined}
                >
                  <span className="support-case-row-top">
                    <span
                      className={`support-priority priority-${row.severity_level}`}
                    >
                      {row.severity_level} priority
                    </span>
                    <time dateTime={row.created_at}>
                      {timeAgo(row.created_at)}
                    </time>
                  </span>
                  {row.pending_assignment ? (
                    <p><strong>Acknowledge assignment</strong>Assigned by {row.pending_assignment.assigned_by}</p>
                  ) : (
                    <p>{row.description}</p>
                  )}
                  <span className="support-case-row-bottom">
                    <span className={`support-status status-${row.status}`}>
                      {row.pending_assignment ? "New assignment" : statusName(row.status)}
                    </span>
                    <span>
                      #{row.id.slice(0, 8).toUpperCase()}
                      {row.pending_assignment ? <ChevronRight size={14} aria-hidden="true" /> : (
                        <>
                          <MessageSquare size={12} />
                          {row.message_count || 0}
                          <Paperclip size={12} />
                          {row.evidence_count || 0}
                        </>
                      )}
                    </span>
                  </span>
                </button>
              ))
            ) : (
              <div className="support-empty-inline">
                <Inbox />
                <p>No cases here yet.</p>
                <span>
                  {role !== "admin"
                    ? "New assignments will appear here."
                    : "New support requests will appear in this queue."}
                </span>
              </div>
            )}
          </div>
          <div className="support-queue-pagination">
            <button
              className="support-icon-button"
              aria-label="Previous queue page"
              disabled={!page || loading}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <span>Page {page + 1}</span>
            <button
              className="support-icon-button"
              aria-label="Next queue page"
              disabled={rows.length < 25 || loading}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
          <p className="support-inbox-footer">
            <Shield size={14} /> No bulk exports. Case access is scoped.
          </p>
        </aside>
        {selectedId ? (
          role === "none" || (!selectedCase && linkedCase?.id !== selectedId) ? (
            <section className="support-loading" role="status">Opening case…</section>
          ) : pendingAssignment ? (
            <AssignmentAcknowledgment
              key={selectedId}
              id={selectedId}
              assignment={pendingAssignment}
              onAcknowledged={() => acknowledged(selectedId)}
            />
          ) : <CasePurpose
            key={`${selectedId}:${selectedCase?.scope_id ?? ""}`}
            id={selectedId}
            role={role}
            unassigned={selectedCase?.scope_id === null}
            onChanged={refresh}
            onAreaSaved={areaSaved}
          >
            <CaseWorkspace
              key={selectedId}
              id={selectedId}
              role={role}
              onAreaSaved={areaSaved}
              identity={identity?.watermark || "Support session"}
              onChanged={refresh}
            />
          </CasePurpose>
        ) : (
          <section className="support-welcome">
            <div className="support-welcome-symbol">
              <MessageSquare size={34} />
            </div>
            <p className="support-eyebrow">Listen. Understand. Help.</p>
            <h2>
              One case.
              <br />
              Your full attention.
            </h2>
            <p>
              Choose a request from the inbox to continue a private
              conversation, review shared evidence, and plan the next step.
            </p>
            <div>
              <LockKeyhole size={16} /> Survivors choose what they share.
            </div>
          </section>
        )}
      </div>
      {routingNotice && <p className="support-routing-status" role="status">{routingNotice}</p>}
      {error && (
        <div className="support-global-error" role="alert">
          {error}
        </div>
      )}
      {privateView && (
        <div className="support-privacy-cover">
          <LockKeyhole size={28} />
          <h2>Workspace hidden</h2>
          <p>Return to this window to continue.</p>
        </div>
      )}
    </main>
  );
}
function CaseWorkspace({
  id,
  role,
  identity,
  onChanged,
  onAreaSaved,
}: {
  id: string;
  role: StaffRole;
  identity: string;
  onChanged: () => void;
  onAreaSaved: () => void;
}) {
  const router = useRouter();
  const [row, setRow] = useState<CaseSummary | null>(null);
  const [tab, setTab] = useState<
    "conversation" | "evidence" | "notes" | "events"
  >("conversation");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [revision, setRevision] = useState(0);
  const denied = useRef(false);
  const [accessWarning, setAccessWarning] = useState("");
  const lockCase = useCallback(() => {
    if (denied.current) return;
    denied.current = true;
    setRow(null);
    setError(
      "Your access to this case has changed. Return to the inbox to continue.",
    );
    onChanged();
  }, [onChanged]);
  const checkAccess = useCallback(
    async (signal: AbortSignal) => {
      if (denied.current) return false;
      const result = await getSupabase()
        .rpc("vv_can_work_case", { p_request_id: id })
        .abortSignal(signal);
      if (result.error) throw result.error;
      return result.data === true;
    },
    [id],
  );
  const accessChecked = useCallback(
    (value: boolean) => {
      if (!value) lockCase();
      else setAccessWarning("");
    },
    [lockCase],
  );
  const accessFailed = useCallback(
    () =>
      setAccessWarning(
        "Connection interrupted. Case access will be checked again when connected.",
      ),
    [],
  );
  useConversationSync(checkAccess, accessChecked, accessFailed, lockCase);
  useEffect(() => {
    let active = true;
    getCase(id)
      .then((value) => {
        if (active && !denied.current) {
          setRow(value);
          setError("");
        }
      })
      .catch((e) => {
        if (active) {
          setRow(null);
          setError(supportError(e));
        }
      });
    return () => {
      active = false;
    };
  }, [id, revision]);
  async function mutate(name: string, args: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await supportRpc(name, { p_request_id: id, ...args });
      if (name === "vv_assign_case") setAssignee("");
      setRevision((v) => v + 1);
      onChanged();
    } catch (e) {
      setError(supportError(e));
    } finally {
      setBusy(false);
    }
  }
  const [candidates, setCandidates] = useState<StaffMember[] | null>(null);
  const [candidateError, setCandidateError] = useState("");
  const canAssign = role === "admin" && Boolean(row?.scope_id) &&
    row?.status !== "closed" && row?.status !== "resolved";
  useEffect(() => {
    if (!canAssign) return;
    let active = true;
    setCandidates(null);
    setCandidateError("");
    void supportRpc<StaffMember[]>("vv2_case_assignees", { p_request: id })
      .then((people) => { if (active) setCandidates(people); })
      .catch((cause) => { if (active) setCandidateError(supportError(cause)); });
    return () => { active = false; };
  }, [canAssign, id, revision]);
  const availableCandidates = (candidates ?? []).filter(
    (person) => !row?.team?.some((assigned) => assigned.user_id === person.user_id && assigned.role === "employee"),
  );
  const assignmentControl = canAssign && (
    <>
      <label>
        Assign an employee
        <select value={assignee} disabled={busy || !availableCandidates.length}
          onChange={(event) => setAssignee(event.target.value)}>
          <option value="">Choose a team member</option>
          {availableCandidates.map((person) => (
            <option key={person.user_id} value={person.user_id}>
              {person.display_name} · {person.available_until && Date.parse(person.available_until) > Date.now()
                ? "Available now" : "Away"}
            </option>
          ))}
        </select>
      </label>
      {candidateError ? <p role="alert" className="support-error">{candidateError}</p>
        : candidates === null ? <p className="support-helper">Checking eligible employees…</p>
        : !availableCandidates.length && <p className="support-helper">No unassigned employees currently cover this service area and have room for another case.</p>}
      <button className="support-secondary-button"
        disabled={busy || !availableCandidates.some((person) => person.user_id === assignee)}
        onClick={() => void mutate("vv_assign_case", { p_user_id: assignee, p_active: true })}>
        <UserRoundPlus size={15} /> Assign to case
      </button>
    </>
  );
  if (!row)
    return (
      <section className="support-loading" role={error ? "alert" : "status"}>
        {error || "Opening case…"}
        {error && (
          <button
            className="support-secondary-button"
            onClick={() => router.replace("/admin/dashboard")}
          >
            Return to inbox
          </button>
        )}
      </section>
    );
  const areaRouting = (
    <CaseRouting id={id} scopeId={row.scope_id ?? null} suggestedScopeId={row.requested_scope_id} onSaved={onAreaSaved} />
  );
  return (
    <>
      <section className="support-case-workspace">
        <header className="support-case-header">
          <button
            className="support-mobile-back support-icon-button"
            aria-label="Back to inbox"
            onClick={() => router.replace("/admin/dashboard")}
          >
            <ChevronLeft />
          </button>
          <div>
            <p className="support-eyebrow">Private support case</p>
            <h2>Case #{id.slice(0, 8).toUpperCase()}</h2>
            <span>
              {row.harassment_type && `${row.harassment_type.replaceAll("_", " ")} · `}Opened{" "}
              {new Date(row.created_at).toLocaleDateString()}
            </span>
            <p className="support-case-area">
              Assigned area · <strong>{row.assigned_area ?? (row.scope_id ? "Name unavailable" : "Unassigned")}</strong>
            </p>
            {row.requested_area && row.requested_scope_id !== row.scope_id && (
              <p className="support-case-area">Requested area · {row.requested_area}</p>
            )}
            {role === "case_worker" && row.team?.filter((person) => person.assigned_by).map((person) => (
              <p className="support-case-area" key={person.user_id}>
                Assigned by · <strong>{person.assigned_by}</strong>
              </p>
            ))}
          </div>
          <span className={`support-priority priority-${row.severity_level}`}>
            {row.severity_level} priority
          </span>
        </header>
        <nav className="support-case-tabs" aria-label="Case sections">
          {(
            [
              {
                key: "conversation",
                label: "Conversation",
                icon: MessageSquare,
              },
              { key: "evidence", label: "Evidence", icon: Paperclip },
              { key: "notes", label: "Case notes", icon: NotebookPen },
              { key: "events", label: "Activity", icon: History },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              aria-current={tab === item.key ? "page" : undefined}
              onClick={() => setTab(item.key)}
            >
              <item.icon size={16} />
              {item.label}
            </button>
          ))}
        </nav>
        <div
          className={`support-case-body ${tab === "conversation" ? "is-conversation" : ""}`}
        >
          {accessWarning && (
            <p role="status" className="support-helper">
              {accessWarning}
            </p>
          )}
          {error && (
            <p role="alert" className="support-error">
              {error}
            </p>
          )}
          <details className="support-mobile-details">
            <summary>Case details</summary>
            <label>
              Case status
              <select
                disabled={busy}
                value={row.status}
                onChange={(e) =>
                  mutate("vv_set_case_status", { p_status: e.target.value })
                }
              >
                <option value="pending">Needs response</option>
                <option value="in_progress">In progress</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            {areaRouting}
            <p className="support-helper">
              {row.team?.map((p) => p.display_name).join(", ") ||
                "Area coordinator support only."}
            </p>
            <p className="support-helper">
              {row.allow_volunteer_support
                ? "Volunteer support allowed by the owner."
                : "Volunteer access is off."}
            </p>
            {assignmentControl}
            {role === "admin" && (
              <>
                {row.team?.filter((p) => p.role === "employee").map((p) => (
                  <button
                    className="support-text-button"
                    disabled={busy}
                    key={p.user_id}
                    onClick={() =>
                      mutate("vv_assign_case", {
                        p_user_id: p.user_id,
                        p_active: false,
                      })
                    }
                  >
                    Remove {p.display_name} · {p.role?.replaceAll("_", " ")} ·{" "}
                    {p.languages}
                  </button>
                ))}
              </>
            )}
          </details>
          {tab === "conversation" ? (
            <>
              <details className="support-original-account" open>
                <summary>Survivor’s first message</summary>
                <p className="support-account-text">{row.description}</p>
              </details>
              <Comments
                key={id}
                requestId={id}
                staff
                onSent={() => {
                  // A reply means the case is being worked; spare staff a manual status change.
                  if (row.status === "pending")
                    void mutate("vv_set_case_status", {
                      p_status: "in_progress",
                    });
                }}
              />
            </>
          ) : tab === "evidence" ? (
            <EvidencePanel
              key={id}
              requestId={id}
              reviewer
              watermark={identity}
            />
          ) : (
            <CaseActivityPanel key={`${id}:${tab}`} id={id} kind={tab} />
          )}
        </div>
        <footer className="support-case-footer">
          <Shield size={13} />
          {identity} · #{id.slice(0, 8)} · Keep case information in this
          workspace.
        </footer>
      </section>
      <aside className="support-context" aria-label="Case details">
        <p className="support-eyebrow">Case overview</p>
        <h3>Make the next step clear.</h3>
        <label>
          Case status
          <select
            disabled={busy}
            value={row.status}
            onChange={(e) =>
              mutate("vv_set_case_status", { p_status: e.target.value })
            }
          >
            <option value="pending">Needs response</option>
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        <div className="support-context-section">{areaRouting}</div>
        <div className="support-context-section">
          <h4>Assigned team</h4>
          {row.team?.length ? (
            row.team.map((person) => (
              <div className="support-team-person" key={person.user_id}>
                <span className="support-avatar">{person.display_name[0]}</span>
                <span>
                  {person.display_name}
                  <small>Reviewed support worker</small>
                  {role === "admin" && person.assigned_by && <small>Assigned by {person.assigned_by}</small>}
                </span>
                {role === "admin" && person.role === "employee" && (
                  <button
                    aria-label={`Remove ${person.display_name}`}
                    disabled={busy}
                    onClick={() =>
                      mutate("vv_assign_case", {
                        p_user_id: person.user_id,
                        p_active: false,
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))
          ) : (
            <p className="support-helper">Area coordinator support only.</p>
          )}
          <p className="support-consent">
            <LockKeyhole size={14} />
            {row.allow_volunteer_support
              ? "Assigned employees provide support."
              : "Volunteers cannot access support cases."}
          </p>
          {assignmentControl}
        </div>
        <div className="support-context-section">
          <h4>Working with care</h4>
          <ul>
            <li>Ask before suggesting a next step.</li>
            <li>Keep facts separate from assumptions.</li>
            <li>
              Use case notes for investigation; replies go to the survivor.
            </li>
            <li>
              Do not contact people outside this case or copy evidence
              elsewhere.
            </li>
          </ul>
        </div>
      </aside>
    </>
  );
}
function CaseActivityPanel({
  id,
  kind,
}: {
  id: string;
  kind: "notes" | "events";
}) {
  const [rows, setRows] = useState<CaseActivity[]>([]);
  const [page, setPage] = useState(0);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    getActivity(id, kind, page)
      .then((value) => {
        if (active) {
          setRows(value);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(supportError(e));
      });
    return () => {
      active = false;
    };
  }, [id, kind, page, revision]);
  return (
    <section>
      <div className="support-section-heading">
        <div>
          <p className="support-eyebrow">
            {kind === "notes"
              ? "For the assigned support team"
              : "Recorded case actions"}
          </p>
          <h3>{kind === "notes" ? "Investigation notes" : "Case activity"}</h3>
        </div>
        <button
          className="support-text-button"
          onClick={() => setRevision((v) => v + 1)}
        >
          Refresh
        </button>
      </div>
      {kind === "notes" && (
        <p className="support-helper">
          Internal notes are not sent to the survivor. Record observations, open
          questions and agreed follow-ups. Submitted notes are append-only.
        </p>
      )}
      {error && (
        <p role="alert" className="support-error">
          {error}
        </p>
      )}
      <div className="support-activity">
        {rows.map((row) => (
          <article key={row.id}>
            <span className="support-activity-dot" />
            <div>
              <strong>{row.author_name || row.actor_name}</strong>
              <time>{new Date(row.created_at).toLocaleString()}</time>
              {row.content ? (
                <p>{row.content}</p>
              ) : (
                <p>{row.action?.replaceAll("_", " ")}</p>
              )}
            </div>
          </article>
        ))}
      </div>
      {!rows.length && (
        <p className="support-helper">
          No {kind === "notes" ? "internal notes" : "recorded actions"} on this
          page.
        </p>
      )}
      <div className="support-history-pagination">
        <button disabled={!page} onClick={() => setPage(page - 1)}>
          Newer
        </button>
        <span>Page {page + 1}</span>
        <button disabled={rows.length < 30} onClick={() => setPage(page + 1)}>
          Older
        </button>
      </div>
      {kind === "notes" && (
        <form
          className="support-note-composer"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !text.trim()) return;
            setBusy(true);
            try {
              await supportRpc("vv_add_case_note", {
                p_request_id: id,
                p_content: text.trim(),
              });
              setText("");
              setPage(0);
              setRevision((v) => v + 1);
            } catch (err) {
              setError(supportError(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label htmlFor="case-note">Add an internal note</label>
          <textarea
            id="case-note"
            value={text}
            maxLength={8000}
            onChange={(e) => setText(e.target.value)}
            placeholder="What did you observe? What needs follow-up?"
            required
          />
          <button
            className="support-primary-button"
            disabled={busy || !text.trim()}
          >
            {busy ? "Saving…" : "Save internal note"}
          </button>
        </form>
      )}
    </section>
  );
}
function CasePurpose({
  id,
  role,
  unassigned,
  onChanged,
  onAreaSaved,
  children,
}: {
  id: string;
  role: StaffRole;
  unassigned: boolean;
  onChanged: () => void;
  onAreaSaved: () => void;
  children: React.ReactNode;
}) {
  return role === "admin" || (role === "case_worker" && unassigned) ? (
    <PurposeAccess id={id} kind="case" onChanged={onChanged}
      routing={unassigned ? <CaseRouting id={id} scopeId={null} onSaved={onAreaSaved} /> : undefined}>
      {children}
    </PurposeAccess>
  ) : (
    <>{children}</>
  );
}
