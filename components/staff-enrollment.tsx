"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supportRpc } from "@/lib/support";
import { workforceLabel } from "@/lib/workforce";
import { StaffMfa } from "@/components/staff-mfa";

const inviteKey = "vv-staff-enrollment";

export function useEnrollmentLink() {
  const [token, setToken] = useState("");
  const [volunteer, setVolunteer] = useState(false);
  useEffect(() => {
    function capture() {
      if (window.location.hash === "#volunteer") {
        setVolunteer(true);
        return;
      }
      setVolunteer(false);
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      if (fragment.has("invite")) {
        const incoming = fragment.get("invite") || "";
        const valid = /^[0-9a-f]{64}$/.test(incoming) ? incoming : "";
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname + window.location.search,
        );
        setToken(valid);
        try {
          if (valid) sessionStorage.setItem(inviteKey, valid);
          else sessionStorage.removeItem(inviteKey);
        } catch {
          // A signed-in recipient can still claim the invitation in this tab.
        }
      } else {
        try {
          setToken(sessionStorage.getItem(inviteKey) || "");
        } catch {
          // Browser storage may be disabled.
        }
      }
    }
    capture();
    window.addEventListener("hashchange", capture);
    return () => window.removeEventListener("hashchange", capture);
  }, []);
  function clearToken() {
    setToken("");
    try {
      sessionStorage.removeItem(inviteKey);
    } catch {
      // The invitation is already cleared from this tab.
    }
  }
  return { token, volunteer, clearToken };
}

type Enrollment = {
  id: string;
  role: string;
  display_name: string;
  scope_name: string | null;
  responsibilities: string;
  status: "submitted" | "approved" | "active" | "revoked" | "expired";
};

export function StaffEnrollment(
  { token, clearToken }: { token: string; clearToken: () => void },
) {
  const [rows, setRows] = useState<Enrollment[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setRows(await supportRpc<Enrollment[]>("vv2_my_staff_enrollments"));
      setError("");
    } catch (cause) {
      setError(
        (cause as Error).message ||
          "Could not check the status of your application.",
      );
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const approved = rows.filter((row) => row.status === "approved");
  return (
    <>
      {token && (
        <InvitationProfile
          key={token}
          token={token}
          onSaved={() => {
            clearToken();
            void refresh();
          }}
          onCancel={clearToken}
        />
      )}
      {error && <p className="tm-alert" role="alert">{error}</p>}
      {loading && <p role="status">Checking your invitations…</p>}
      {rows.map((row) => (
        <section className="join-success" key={row.id}>
          <h2>{workforceLabel(row.role)} invitation</h2>
          {row.status === "submitted" && (
            <p>
              Your work profile is waiting for review. Return to this page to
              check its status.
            </p>
          )}
          {row.status === "revoked" && (
            <p>The inviting manager revoked this invitation.</p>
          )}
          {row.status === "expired" && (
            <p>
              This invitation expired. Ask your inviting manager for a new one.
            </p>
          )}
          {row.scope_name && (
            <p>
              Service area · <strong>{row.scope_name}</strong>
            </p>
          )}
          {row.responsibilities && (
            <p style={{ overflowWrap: "anywhere" }}>{row.responsibilities}</p>
          )}
          {row.status === "approved" && (
            <p>
              Your profile is approved. Verify your authenticator to activate
              access.
            </p>
          )}
          {row.status === "active" && (
            <Link className="tm-button tm-full" href="/admin">
              Open staff workspace
            </Link>
          )}
        </section>
      ))}
      {approved.length > 0 && (
        <StaffMfa>
          {approved.map((row) => (
            <button
              key={row.id}
              className="tm-button tm-full"
              disabled={busy !== null}
              onClick={async () => {
                if (busy) return;
                setBusy(row.id);
                setError("");
                try {
                  await supportRpc("vv2_activate_staff_enrollment", {
                    p_id: row.id,
                  });
                  await refresh();
                } catch (cause) {
                  setError(
                    (cause as Error).message ||
                      "Could not activate staff access.",
                  );
                } finally {
                  setBusy(null);
                }
              }}
            >
              {approved.length === 1
                ? "Activate staff access"
                : `Activate access for ${
                  row.scope_name || workforceLabel(row.role)
                }`}
            </button>
          ))}
        </StaffMfa>
      )}
      {(error || rows.some((row) => row.status === "submitted")) && (
        <button
          type="button"
          className="tm-text-button"
          onClick={() => void refresh()}
        >
          Refresh invitation status
        </button>
      )}
    </>
  );
}

function InvitationProfile(
  { token, onSaved, onCancel }: {
    token: string;
    onSaved: () => void;
    onCancel: () => void;
  },
) {
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void supportRpc<string>("vv2_staff_enrollment_link", { p_token: token })
      .then((status) => {
        if (live) setLink(status);
      })
      .catch(() => {
        if (live) setLink("error");
      });
    return () => {
      live = false;
    };
  }, [token]);

  if (link === "new") {
    return <WorkProfile token={token} onSaved={onSaved} onCancel={onCancel} />;
  }
  if (!link) return <p role="status">Checking the invitation link…</p>;
  if (link === "claimed") return null;
  return (
    <p className="tm-alert" role="alert">
      {link === "unavailable"
        ? "This invitation is unavailable. Try signing in with the verified email it was sent to."
        : "Could not check the invitation. Reopen the link to try again."}
    </p>
  );
}

function WorkProfile(
  { token, onSaved, onCancel }: {
    token: string;
    onSaved: () => void;
    onCancel: () => void;
  },
) {
  const [name, setName] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [languages, setLanguages] = useState("");
  const [skills, setSkills] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="tm-form"
      method="post"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          await supportRpc("vv2_submit_staff_enrollment", {
            p_token: token,
            p_name: name,
            p_org: organisation,
            p_languages: languages,
            p_skills: skills,
          });
          onSaved();
        } catch (cause) {
          setError(
            (cause as Error).message || "Could not submit your work profile.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Submit your work profile</h2>
      <label className="tm-field">
        <span>Work display name</span>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          minLength={2}
          maxLength={80}
          required
        />
      </label>
      <label className="tm-field">
        <span>Organisation</span>
        <input
          value={organisation}
          onChange={(event) => setOrganisation(event.target.value)}
          minLength={2}
          maxLength={120}
          required
        />
      </label>
      <label className="tm-field">
        <span>Languages (optional)</span>
        <input
          value={languages}
          onChange={(event) => setLanguages(event.target.value)}
          maxLength={250}
        />
      </label>
      <label className="tm-field">
        <span>Skills (optional)</span>
        <textarea
          value={skills}
          onChange={(event) => setSkills(event.target.value)}
          maxLength={500}
        />
      </label>
      {error && <p className="tm-alert" role="alert">{error}</p>}
      <button className="tm-button tm-full" disabled={busy}>
        Submit for review
      </button>
      <button
        className="tm-text-button"
        type="button"
        disabled={busy}
        onClick={onCancel}
      >
        Close invitation
      </button>
    </form>
  );
}
