"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getSupabase } from "@/lib/supabase";
import { supportRpc } from "@/lib/support";
import { type OperatingScope, workforceLabel } from "@/lib/workforce";

type StaffEnrollment = {
  id: string;
  email: string;
  role: "admin" | "employee" | "volunteer";
  delivery_method: "email" | "link";
  expires_at: string;
  sent_at: string | null;
  submitted_at: string | null;
  approved: boolean;
  display_name: string | null;
  organisation: string | null;
  languages: string;
  skills: string;
};

type LegacyInvitation = {
  id: string;
  scope_id: string;
  role: string;
  display_name: string;
  expires_at: string;
};

type PrivateInvite = { id: string; email: string; token: string };
const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="tm-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

async function sendInvitation(id: string, email: string, volunteer: boolean) {
  const { data, error } = await getSupabase().functions.invoke<
    { message: string }
  >("staff-invitations", {
    body: { id, email, volunteer },
  });
  if (error instanceof FunctionsHttpError) {
    const body = (await error.context.json().catch(() => null)) as {
      message?: string;
    } | null;
    throw new Error(
      body?.message || "Invitation email is unavailable. Try again shortly.",
    );
  }
  if (error) throw error;
  return data?.message || "Resend accepted the invitation email.";
}

function invitationStatus(row: StaffEnrollment) {
  if (row.approved) return "Approved · waiting for authenticator verification";
  if (row.submitted_at) return "Pending review";
  if (row.delivery_method === "link") {
    return "Link created · waiting for work profile";
  }
  if (!row.sent_at) return "Email delivery unconfirmed";
  return row.role === "volunteer"
    ? "Application link sent"
    : "Invited · waiting for work profile";
}

export function StaffInvitations({
  role,
  scopes,
  legacy,
}: {
  role: "superadmin" | "admin";
  scopes: OperatingScope[];
  legacy: LegacyInvitation[];
}) {
  const [email, setEmail] = useState("");
  const [volunteer, setVolunteer] = useState(false);
  const [delivery, setDelivery] = useState<"link" | "email">("link");
  const [share, setShare] = useState<{ url: string; email?: string } | null>(
    null,
  );
  const [copyStatus, setCopyStatus] = useState("");
  const draft = useRef<PrivateInvite | null>(null);
  const [rows, setRows] = useState<StaffEnrollment[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [revokingOld, setRevokingOld] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = useCallback(async () => {
    try {
      setRows(
        await supportRpc<StaffEnrollment[]>("vv2_staff_enrollment_queue"),
      );
      setListError("");
    } catch (cause) {
      setListError((cause as Error).message || "Could not load invitations.");
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      setNotice(await action());
    } catch (cause) {
      setError(
        (cause as Error).message || "The invitation could not be updated.",
      );
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  const reviewing = rows?.find((row) =>
    row.id === selected && row.submitted_at && !row.approved
  );
  const staffRole = role === "superadmin" ? "Area admin" : "Employee";
  const needsEmail = !volunteer || delivery === "email";

  async function createPrivateLink() {
    setCopyStatus("");
    if (volunteer) {
      setShare({
        url: new URL("/join#volunteer", window.location.origin).href,
      });
      return "Volunteer application link ready.";
    }
    const recipient = email.trim().toLowerCase();
    const invite = draft.current?.email === recipient ? draft.current : {
      id: crypto.randomUUID(),
      email: recipient,
      token: hex(crypto.getRandomValues(new Uint8Array(32))),
    };
    draft.current = invite;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(invite.token),
    );
    await supportRpc("vv2_issue_staff_enrollment", {
      p_id: invite.id,
      p_email: invite.email,
      p_token_hash: hex(new Uint8Array(digest)),
      p_volunteer: false,
      p_delivery_method: "link",
    });
    const url = new URL(`/join#invite=${invite.token}`, window.location.origin);
    setShare({ url: url.href, email: invite.email });
    draft.current = null;
    setEmail("");
    return "Private invitation link ready.";
  }

  return (
    <>
      <Dialog
        open={share !== null}
        onOpenChange={(open) => {
          if (!open) setShare(null);
        }}
      >
        <DialogContent className="tm-invite-dialog">
          <DialogHeader>
            <DialogTitle>
              {share?.email
                ? "Private invitation link"
                : "Volunteer application link"}
            </DialogTitle>
            <DialogDescription>
              {share?.email
                ? `Share this link privately with ${share.email}. It expires in seven days and requires sign-in with that verified email.`
                : "Share this link with someone interested in applying to volunteer."}
            </DialogDescription>
          </DialogHeader>
          {share && (
            <>
              <label className="tm-field">
                <span>Invitation URL</span>
                <input
                  readOnly
                  value={share.url}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
              <button
                className="tm-button tm-full"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(share.url);
                    setCopyStatus("Link copied.");
                  } catch {
                    setCopyStatus(
                      "Select the invitation URL and copy it manually.",
                    );
                  }
                }}
              >
                Copy invite link
              </button>
              {copyStatus && <p role="status">{copyStatus}</p>}
            </>
          )}
        </DialogContent>
      </Dialog>
      {error && <p className="tm-alert" role="alert">{error}</p>}
      {notice && <p className="tm-banner" role="status">{notice}</p>}
      <div className="tm-enroll-grid">
        <section className="tm-panel" style={{ padding: 24 }}>
          <h2>Create an invitation</h2>
          <p>
            Staff submit a work profile using the invited email. You assign the
            service area and responsibilities during review.
          </p>
          <form
            className="tm-form"
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                if (delivery === "link") return createPrivateLink();
                const result = await sendInvitation(
                  crypto.randomUUID(),
                  email,
                  volunteer,
                );
                setEmail("");
                return result;
              });
            }}
          >
            <Field label="Invitation type">
              <select
                value={volunteer ? "volunteer" : "staff"}
                onChange={(event) =>
                  setVolunteer(event.target.value === "volunteer")}
                disabled={busy}
              >
                <option value="staff">{staffRole}</option>
                <option value="volunteer">Volunteer application</option>
              </select>
            </Field>
            <Field label="How to share">
              <select
                value={delivery}
                disabled={busy}
                onChange={(event) => {
                  setDelivery(
                    event.target.value === "email" ? "email" : "link",
                  );
                }}
              >
                <option value="link">Copy invite link</option>
                <option value="email">Send email with Resend</option>
              </select>
            </Field>
            {volunteer && (
              <p>
                The link opens the volunteer application. Local review and
                independent field approval still apply.
              </p>
            )}
            {needsEmail && (
              <Field label={volunteer ? "Email address" : "Work email address"}>
                <input
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(event) =>
                    setEmail(event.target.value)}
                  maxLength={254}
                  required
                  disabled={busy}
                />
              </Field>
            )}
            <button className="tm-button" disabled={busy}>
              {delivery === "link"
                ? "Create invite link"
                : "Send invitation email"}
            </button>
          </form>
        </section>
        <section className="tm-panel" style={{ padding: 24 }}>
          <h2>Invitations and profile reviews</h2>
          {listError && <p className="tm-alert" role="alert">{listError}</p>}
          {!rows && !listError && <p role="status">Loading invitations…</p>}
          {rows?.length === 0 && <p>No open invitations.</p>}
          {rows?.map((row) => (
            <article key={row.id} style={{ padding: "16px 0" }}>
              <h3 style={{ overflowWrap: "anywhere" }}>
                {row.display_name || row.email}
              </h3>
              <p>
                {row.display_name && <>{row.email} ·</>}
                {row.role === "volunteer"
                  ? "Volunteer application"
                  : workforceLabel(row.role)} · {invitationStatus(row)}
              </p>
              <div className="tm-actions">
                {row.submitted_at && !row.approved && (
                  <button
                    className="tm-text-button"
                    disabled={busy}
                    onClick={() => setSelected(row.id)}
                  >
                    Review profile
                  </button>
                )}
                {row.delivery_method === "email" && !row.sent_at &&
                  !row.submitted_at && (
                  <button
                    className="tm-text-button"
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        sendInvitation(
                          row.id,
                          row.email,
                          row.role === "volunteer",
                        )
                      )}
                  >
                    Retry email
                  </button>
                )}
                {(row.role !== "volunteer" || !row.sent_at) && (
                  <button
                    className="tm-text-button"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !window.confirm("Revoke this outstanding invitation?")
                      ) return;
                      void run(async () => {
                        await supportRpc("vv2_revoke_staff_enrollment", {
                          p_id: row.id,
                        });
                        if (selected === row.id) {
                          setSelected(null);
                        }
                        return "Invitation revoked.";
                      });
                    }}
                  >
                    Revoke invitation
                  </button>
                )}
              </div>
            </article>
          ))}
          {legacy.filter((item) => !revokingOld.includes(item.id)).map((
            item,
          ) => (
            <article key={item.id} style={{ padding: "16px 0" }}>
              <h3>{item.display_name}</h3>
              <p>
                Existing invitation code · {workforceLabel(item.role)} · expires
                {" "}
                {new Date(item.expires_at).toLocaleDateString()}
              </p>
              <button
                className="tm-text-button"
                disabled={busy}
                onClick={() => {
                  if (
                    !window.confirm("Revoke this outstanding invitation?")
                  ) return;
                  void run(async () => {
                    await supportRpc("vv2_revoke_invite", {
                      p_id: item.id,
                      p_reason: "Inviter cancelled the outstanding invitation",
                    });
                    setRevokingOld((current) => [...current, item.id]);
                    return "Invitation revoked.";
                  });
                }}
              >
                Revoke invitation
              </button>
            </article>
          ))}
        </section>
      </div>
      {reviewing && (
        <ReviewWorkProfile
          key={reviewing.id}
          row={reviewing}
          scopes={scopes}
          busy={busy}
          onClose={() => setSelected(null)}
          run={run}
        />
      )}
    </>
  );
}

function ReviewWorkProfile({ row, scopes, busy, onClose, run }: {
  row: StaffEnrollment;
  scopes: OperatingScope[];
  busy: boolean;
  onClose: () => void;
  run: (action: () => Promise<string>) => Promise<void>;
}) {
  const [name, setName] = useState(row.display_name || "");
  const [organisation, setOrganisation] = useState(row.organisation || "");
  const [languages, setLanguages] = useState(row.languages);
  const [skills, setSkills] = useState(row.skills);
  const [scope, setScope] = useState("");
  const [responsibilities, setResponsibilities] = useState("");
  const [reference, setReference] = useState("");
  const [checks, setChecks] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section className="tm-panel" style={{ padding: 24, marginTop: 24 }}>
      <h2 ref={heading} tabIndex={-1}>Review work profile</h2>
      <p>{row.email} · {workforceLabel(row.role)}</p>
      <form
        method="post"
        className="tm-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await supportRpc("vv2_review_staff_enrollment", {
              p_id: row.id,
              p_scope: scope,
              p_name: name,
              p_org: organisation,
              p_languages: languages,
              p_skills: skills,
              p_responsibilities: responsibilities,
              p_reference: reference,
              p_checks: checks,
            });
            onClose();
            return "Work profile approved. The recipient can activate access in Join after verifying their authenticator.";
          });
        }}
      >
        <Field label="Work display name">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            minLength={2}
            maxLength={80}
            required
          />
        </Field>
        <Field label="Organisation">
          <input
            value={organisation}
            onChange={(event) => setOrganisation(event.target.value)}
            minLength={2}
            maxLength={120}
            required
          />
        </Field>
        <Field label="Languages">
          <input
            value={languages}
            onChange={(event) => setLanguages(event.target.value)}
            maxLength={250}
          />
        </Field>
        <Field label="Skills">
          <textarea
            value={skills}
            onChange={(event) => setSkills(event.target.value)}
            maxLength={500}
          />
        </Field>
        <Field label="Service area">
          <select
            value={scope}
            onChange={(event) => setScope(event.target.value)}
            required
          >
            <option value="">Choose an area</option>
            {scopes.filter((item) => !item.retired_at).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.kind}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Responsibilities (optional)">
          <textarea
            value={responsibilities}
            onChange={(event) => setResponsibilities(event.target.value)}
            maxLength={500}
          />
        </Field>
        <Field label="Review record reference">
          <input
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            minLength={5}
            maxLength={300}
            required
          />
        </Field>
        <label className="tm-check">
          <input
            type="checkbox"
            checked={checks}
            onChange={(event) => setChecks(event.target.checked)}
            required
          />
          I completed identity, reference, interview, training and
          confidentiality checks and can provide the review record.
        </label>
        <div className="tm-actions">
          <button className="tm-button" disabled={busy}>
            Approve work profile
          </button>
          <button
            className="tm-text-button"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            Close review
          </button>
        </div>
      </form>
    </section>
  );
}
