import type { SmsState } from "../../../shared/sos.ts";
import type { LocalSos } from "./sos-client.ts";
import type { Vault } from "../state/AppState.tsx";

export const SOS_RESOLUTION_WINDOW = 30 * 60_000;
export const SOS_CLOSURE_SYNC_WINDOW = 24 * 60 * 60_000;

export type SosClosureContact = {
  id: string;
  phone: string;
  originalAttemptId: string;
  reached: boolean;
  attemptId: string;
  update: SmsState | "skipped";
};

export type SosClosure = {
  id: string;
  status: "resolved" | "cancelled";
  alias: string;
  closedAt: number;
  server: "pending" | "confirmed" | "device" | "expired";
  mayUseRelay: boolean;
  cloudRelay: boolean;
  contacts: SosClosureContact[];
};

export function originalSmsHandedOff(state: SmsState | "missing", acceptedParts = 0) {
  return acceptedParts > 0 || ["submitted", "sent", "delivered"].includes(state);
}

export function prepareSosClosure(
  event: LocalSos,
  status: SosClosure["status"],
  signedIn: boolean,
  now: number,
  uuid: () => string,
): SosClosure {
  const needsSync = signedIn && Boolean(
    event.cloudCreated || event.cloudRequested ||
      (event.cloudRequested === undefined &&
       (event.preferences.relay || event.preferences.volunteers || event.preferences.police)),
  );
  return {
    id: event.id,
    status,
    alias: event.preferences.alias,
    closedAt: now,
    server: needsSync ? "pending" : "device",
    mayUseRelay: needsSync && event.preferences.relay,
    cloudRelay: false,
    contacts: status === "resolved" ? event.contacts.map((contact) => ({
      id: contact.id,
      phone: contact.phone,
      originalAttemptId: contact.attemptId,
      reached: originalSmsHandedOff(contact.state),
      attemptId: uuid(),
      update: "ready",
    })) : [],
  };
}

export function needsSosClosureWork(closure: SosClosure) {
  return closure.server === "pending" || (
    closure.status === "resolved" && !closure.cloudRelay &&
    closure.contacts.some(({ update }) => ["ready", "submitted", "sent"].includes(update))
  );
}

export function recordSosClosure(
  vault: Vault,
  id: string,
  status: SosClosure["status"],
  signedIn: boolean,
  now: number,
  uuid: () => string,
): Vault {
  if (vault.sos?.id !== id || vault.sos.status !== "active") return vault;
  const closure = prepareSosClosure(vault.sos, status, signedIn, now, uuid);
  return {
    ...vault,
    sos: { ...vault.sos, status, closePending: closure.server === "pending" },
    sosClosures: [...(vault.sosClosures || []).filter(needsSosClosureWork), closure],
  };
}
