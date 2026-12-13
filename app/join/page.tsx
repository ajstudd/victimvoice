"use client";
import { BrandMark } from "@/components/brand-mark";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, LockKeyhole } from "lucide-react";
import { staffHomeForRole } from "@/lib/staff-routing";
import { useWorkforceSession } from "@/hooks/useWorkforceSession";
import { getSupabase, signOut } from "@/lib/supabase";
import { supportRpc } from "@/lib/support";
import { type WorkforceContext, workforceLabel } from "@/lib/workforce";
import { StaffMfa } from "@/components/staff-mfa";
import { StaffRouteStatus } from "@/components/staff-entry";
import {
  StaffEnrollment,
  useEnrollmentLink,
} from "@/components/staff-enrollment";

export default function JoinStaff() {
  const state = useWorkforceSession();
  const enrollment = useEnrollmentLink();
  const [showCode, setShowCode] = useState(false);
  if (!enrollment.volunteer && (state.loading || state.error)) {
    return <StaffRouteStatus error={state.error} retry={state.retry} />;
  }
  return (
    <main className="join-page">
      <Link className="tm-brand join-brand" href="/">
        <span>
          <BrandMark size={28} />
        </span>
        <div>
          Victim Voice<small>STAFF INVITATIONS</small>
        </div>
      </Link>
      <section className="join-card">
        {enrollment.volunteer
          ? (
            <>
              <h1>Apply to volunteer</h1>
              <p>
                Open Victim Voice and complete Offer support. Your local team
                will review your application before you can respond.
              </p>
              <a className="tm-button tm-full" href="victimvoice://responder">
                Open the volunteer application <ArrowRight size={16} />
              </a>
              <p className="join-note">
                In the installed app, you can also open Settings → Offer
                support.
              </p>
            </>
          )
          : (
            <>
              <h1>Join your local team</h1>
              <p>
                Sign in with the verified email that received your invitation.
                Submit your work profile, then return here after your review to
                activate staff access.
              </p>
              {!state.userId
                ? (
                  <>
                    <Link
                      className="tm-button tm-full"
                      href="/login?next=%2Fjoin"
                    >
                      Sign in or sign up with Google <ArrowRight size={16} />
                    </Link>
                    <Link
                      className="tm-button secondary tm-full"
                      href="/admin/login?next=%2Fjoin"
                    >
                      Use an existing staff email and password
                    </Link>
                  </>
                )
                : (
                  <>
                    <div className="join-account">
                      <strong>{state.accountLabel}</strong>
                      <button
                        className="tm-text-button"
                        onClick={() =>
                          void signOut().catch(() => state.retry())}
                      >
                        Use another account
                      </button>
                    </div>
                    <StaffEnrollment
                      key={state.userId}
                      token={enrollment.token}
                      clearToken={enrollment.clearToken}
                    />
                    <details
                      style={{ marginTop: 16 }}
                      onToggle={(event) =>
                        setShowCode(event.currentTarget.open)}
                    >
                      <summary>Enter an existing invitation code</summary>
                      {showCode && (
                        <StaffMfa key={state.userId}>
                          <AcceptInvitation userId={state.userId} />
                        </StaffMfa>
                      )}
                    </details>
                  </>
                )}
              <p className="join-note">
                <LockKeyhole size={16} />{" "}
                Staff access requires a completed review and authenticator
                verification.
              </p>
            </>
          )}
      </section>
      {!enrollment.volunteer && (
        <p className="join-footer">
          Want to volunteer? Apply in the Victim Voice app under Offer support.
        </p>
      )}
      {!enrollment.volunteer && state.userId &&
        staffHomeForRole(state.context?.role || "", state.responderRole) && (
        <Link className="tm-text-button" href="/admin">
          Open your staff workspace <ArrowRight size={14} />
        </Link>
      )}
    </main>
  );
}

function AcceptInvitation({ userId }: { userId: string }) {
  const [code, setCode] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [accepted, setAccepted] = useState<WorkforceContext | null>(null);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) setCode("");
    };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  if (accepted) {
    return (
      <section className="join-success" role="status">
        <span className="tm-section-icon">
          <Check size={24} />
        </span>
        <h2>Invitation accepted</h2>
        <p>
          Your current role is <strong>{workforceLabel(accepted.role)}</strong>.
        </p>
        {accepted.memberships.map((m) => (
          <p key={m.scope_id}>
            <strong>{m.scope_name}</strong> · {workforceLabel(m.role)}
            <br />
            <small>
              Access review due {new Date(m.expires_at).toLocaleDateString()}
            </small>
          </p>
        ))}
        <Link className="tm-button tm-full" href="/admin">
          Open staff workspace <ArrowRight size={16} />
        </Link>
        <button
          className="tm-text-button"
          onClick={() => {
            setAccepted(null);
            setError("");
          }}
        >
          Accept another invitation
        </button>
      </section>
    );
  }
  return (
    <form
      method="post"
      className="tm-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          const r = await getSupabase().auth.getSession();
          if (r.data.session?.user.id !== userId) {
            throw Error(
              "Your account changed. Sign in with the account that was invited.",
            );
          }
          await supportRpc("vv2_accept_staff", { p_token: code.trim() });
          setCode("");
          const context = await supportRpc<WorkforceContext>("vv2_context");
          const current = await getSupabase().auth.getSession();
          if (current.data.session?.user.id === userId) setAccepted(context);
        } catch (cause) {
          setError((cause as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Personal invitation code
        <input
          required
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={100}
          value={code}
          disabled={busy}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Paste the code your admin shared"
        />
      </label>
      <p className="tm-form-note">
        The code works once, for the invited account, within seven days. An
        expired code needs a new invitation from your admin.
      </p>
      <button className="tm-button tm-full" disabled={busy || !code.trim()}>
        {busy ? "Accepting invitation…" : "Accept invitation"}
      </button>
      {error && (
        <p className="tm-alert" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
