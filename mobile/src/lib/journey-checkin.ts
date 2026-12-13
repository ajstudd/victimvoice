import type { Session } from "@supabase/supabase-js";
import type { SosContact } from "../../../shared/sos";
import { sosRequest } from "./sos-client";

type AlertStatus = {
  deadline: string;
  state: "armed" | "closed" | "missed" | "expired";
  submitted: number;
  failed: number;
};

export type JourneyAlert = {
  id: string;
  name: string;
  minutes: number;
  contacts: SosContact[];
  status?: AlertStatus;
};

export function journeyAlertNotice(alert: JourneyAlert, hasTimeLeft: boolean) {
  switch (alert.status?.state) {
    case "armed":
      return hasTimeLeft
        ? "Contact texts are armed. Finish online before the deadline to stop them."
        : "Check-in due. Your contacts may be texted.";
    case "closed":
      return "Contact texts are off for this check-in.";
    case "expired":
      return "The deadline passed without a text attempt.";
    case "missed":
      return "Texting started for this missed check-in. Delivery is unconfirmed.";
    default:
      return "Text alerts are unconfirmed. Check the server before relying on them.";
  }
}

export async function requireJourneyAlertService(session: Session) {
  const message = "Scheduled texting is unavailable right now. You can turn off contact texts and start an on-device timer.";
  const service = await sosRequest(session, { action: "journey_ready" }).catch(() => {
    throw Error(message);
  });
  if (service?.ready !== true) throw Error(message);
}

export async function requestJourneyAlert(
  session: Session | null,
  alert: JourneyAlert,
  action: "arm" | "status" | "extend" | "close",
): Promise<AlertStatus | null> {
  if (!session) throw Error("Sign in to manage your check-in texts.");
  const data = await sosRequest(
    session,
    {
      action: `journey_${action}`,
      id: alert.id,
      ...(action === "arm" && {
        name: alert.name,
        minutes: alert.minutes,
        contacts: alert.contacts,
      }),
      ...(action === "extend" && { deadline: alert.status?.deadline }),
    },
    "The server could not confirm the update. Reconnect and check the alert status.",
  );
  if (data === null && action === "status") return null;
  if (
    !data ||
    typeof data.deadline !== "string" ||
    !Number.isFinite(Date.parse(data.deadline)) ||
    !["armed", "closed", "missed", "expired"].includes(data.state) ||
    !Number.isInteger(data.submitted) || !Number.isInteger(data.failed)
  )
    throw Error("The server could not confirm the update. Reconnect and check the alert status.");
  return { deadline: data.deadline, state: data.state, submitted: data.submitted, failed: data.failed };
}
