import { createClient } from "@supabase/supabase-js";

const encode = new TextEncoder();
const hex = (bytes: ArrayBuffer) =>
  Array.from(
    new Uint8Array(bytes),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
const emailPattern = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function inviteSite() {
  try {
    const url = new URL(Deno.env.get("VV_INVITE_SITE_URL") ?? "");
    if (
      url.protocol === "https:" && !url.username && !url.password &&
      url.href === url.origin + "/"
    ) {
      return url.origin;
    }
  } catch {
    // Configuration is checked before creating an invitation.
  }
  return "";
}

async function inviteToken(secret: string, user: string, id: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encode.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encode.encode(`vv-staff-enrollment/v1/${user}/${id}`),
    ),
  );
}

Deno.serve(async (request) => {
  const site = inviteSite();
  const origin = request.headers.get("origin");
  const headers = new Headers({
    "Vary": "Origin",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
  });
  if (site && origin === site) headers.set("Access-Control-Allow-Origin", site);
  function reply(message: string, status: number) {
    return new Response(JSON.stringify({ message }), { headers, status });
  }
  if (origin && origin !== site && site) {
    return reply("This site cannot send invitations.", 403);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { headers, status: 204 });
  }
  if (request.method !== "POST") {
    return reply("Use POST to send an invitation.", 405);
  }

  const apiKey = Deno.env.get("RESEND_API_KEY")?.trim();
  const sender = Deno.env.get("RESEND_FROM_EMAIL")?.trim();
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (
    !site || !apiKey || !sender || !emailPattern.test(sender) || !supabaseUrl ||
    !publicKey || !serviceKey
  ) {
    return reply(
      "Invitation email is unavailable. Check the Resend sender and site configuration.",
      503,
    );
  }
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return reply("Sign in to send an invitation.", 401);
  }
  try {
    const client = createClient(supabaseUrl, publicKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: auth, error: authError } = await client.auth.getUser(
      authorization.slice(7),
    );
    if (authError || !auth.user) {
      return reply("Sign in again to send an invitation.", 401);
    }
    const body = await request.json().catch(() => null);
    const id = typeof body?.id === "string" ? body.id : "";
    const email = typeof body?.email === "string"
      ? body.email.trim().toLowerCase()
      : "";
    const volunteer = body?.volunteer;
    if (
      !uuidPattern.test(id) || email.length > 254 ||
      !emailPattern.test(email) || typeof volunteer !== "boolean"
    ) {
      return reply(
        "Enter one valid email address and choose the invitation type.",
        400,
      );
    }

    // Derive the same opaque token on retries. The database stores only its hash.
    const token = await inviteToken(serviceKey, auth.user.id, id);
    const result = await client.rpc("vv2_issue_staff_enrollment", {
      p_id: id,
      p_email: email,
      p_token_hash: hex(
        await crypto.subtle.digest("SHA-256", encode.encode(token)),
      ),
      p_volunteer: volunteer,
    });
    if (result.error) {
      return result.error.code === "P0001"
        ? reply(result.error.message, 400)
        : reply("Invitation could not be created. Try again shortly.", 503);
    }
    if (result.data?.sent === true) {
      return reply("Resend accepted this invitation email.", 200);
    }

    const link =
      new URL(volunteer ? "/join#volunteer" : `/join#invite=${token}`, site)
        .href;
    const text = volunteer
      ? `You are invited to apply to volunteer with Victim Voice. Open ${link} for directions to the volunteer application. The local team will review your application before any volunteer access is granted.`
      : `You are invited to join the Victim Voice team. Open ${link} and sign in with the email address that received this invitation. Complete your work profile for review. Your invitation expires in seven days. Staff access requires approval and authenticator verification.`;
    const delivery = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `victimvoice-enrollment/${id}`,
      },
      body: JSON.stringify({
        from: `Victim Voice <${sender}>`,
        to: [email],
        subject: volunteer
          ? "Apply to volunteer with Victim Voice"
          : "Your Victim Voice team invitation",
        text,
      }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (!delivery?.ok) {
      return reply(
        "Resend did not confirm sending. Check the verified sender and retry from Invitations.",
        502,
      );
    }
    const service = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const recorded = await service.rpc("vv2_note_staff_enrollment_email", {
      p_id: id,
      p_sender: auth.user.id,
    });
    if (recorded.error) {
      return reply(
        "Resend accepted the email. Retry to refresh its delivery status.",
        200,
      );
    }
    return reply("Resend accepted the invitation email.", 200);
  } catch {
    return reply(
      "Invitation email could not be completed. Try again shortly.",
      503,
    );
  }
});
