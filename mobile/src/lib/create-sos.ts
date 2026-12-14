import type { LocalSos, SosPreferences } from "./sos-client";
import type { SmsCapabilities } from "./sms-permission";
import {
  validateSosContacts,
  freshSosLocation,
  type SosLocation,
} from "../../../shared/sos.ts";

export const SOS_DISPATCH_WINDOW = 5 * 60_000;

export function usesCloudDispatch(preferences: SosPreferences) {
  return preferences.relay || preferences.volunteers || preferences.police;
}

export function createDeskSos(
  preferences: SosPreferences,
  location: SosLocation | null,
  uuid: () => string,
  now: number,
): LocalSos {
  return {
    id: uuid(),
    createdAt: now,
    status: "active",
    cloudRequested: false,
    deskRequested: true,
    preferences: {
      ...preferences,
      alias: preferences.alias.trim() || "Person requesting help",
      callback: "",
      relay: false,
      volunteers: false,
      police: false,
    },
    location: freshSosLocation(location),
    contacts: [],
  };
}

export function createSos(
  preferences: SosPreferences,
  contacts: { id: string; name: string; phone: string }[],
  location: SosLocation | null,
  uuid: () => string,
  now: number,
): LocalSos {
  if (!preferences.alias.trim())
    throw Error("Add your alert name in Safety message setup.");
  const chosen = validateSosContacts(contacts);
  return {
    id: uuid(),
    createdAt: now,
    status: "active",
    cloudRequested: false,
    preferences: { ...preferences },
    location: freshSosLocation(location),
    contacts: chosen.map((c) => ({
      ...c,
      attemptId: uuid(),
      state: "ready",
      fallbackAllowed: false,
    })),
  };
}
export function hasActiveSos(event: LocalSos | undefined, now: number) {
  return event?.status === "active" && now - event.createdAt < 30 * 60000;
}

export function availableSosDelivery(
  sim: SmsCapabilities | null,
  allowBackup: boolean,
  signedIn: boolean,
  backupAvailable: boolean,
) {
  if (sim?.supported && sim.permission && sim.defaultSim) return "sim";
  if (allowBackup && signedIn && backupAvailable) return "backup";
  return null;
}
