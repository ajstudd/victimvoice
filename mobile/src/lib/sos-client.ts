import type { AreaOption } from "../../../shared/area-search";
import type { Session } from "@supabase/supabase-js";
import type { SmsState, SosContact, SosLocation } from "../../../shared/sos";
export type SosPreferences = {
  alias: string;
  callback: string;
  includeLocation?: boolean;
  region: string;
  relay: boolean;
  volunteers: boolean;
  police: boolean;
};
export type LocalSos = {
  id: string;
  createdAt: number;
  status: "active" | "resolved" | "cancelled";
  preferences: SosPreferences;
  location: SosLocation | null;
  contacts: (SosContact & {
    attemptId: string;
    state: SmsState;
    fallbackAllowed: boolean;
  })[];
  cloudCreated?: boolean;
  cloudRequested?: boolean;
  deskRequested?: boolean;
  closePending?: boolean;
  cloudError?: string;
};
export const defaultSosPreferences: SosPreferences = {
  alias: "",
  callback: "",
  includeLocation: false,
  region: "",
  relay: false,
  volunteers: false,
  police: false,
};
export type SosRecord = {
  id: string;
  created_at: string;
  expires_at: string;
  status: string;
  region_id: string | null;
  routing: string;
  alias: string | null;
  callback: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  recipients: { id: string; name: string; state: string }[] | null;
  accepted: number;
  offers: number;
  details_allowed: boolean;
  chat_allowed?: boolean;
  resolution_updates?: {
    channel: "sms" | "push";
    contact_id: string | null;
    status: string;
  }[];
};
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export async function sosRequest(
  session: Session,
  body: Record<string, unknown>,
  timeoutMessage = "Cloud result is uncertain. Checking the same incident again will not create a new SMS request.",
) {
  if (!url || !key) throw Error("Cloud sending is not configured.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url + "/functions/v1/sos", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + session.access_token,
        apikey: key,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok)
      throw Error(
        result.error ||
          "Could not reach the messaging service. You can still call your contacts or try texting from your phone.",
      );
    return result;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw Error(timeoutMessage);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
export type SosCapabilities = {
  relay: boolean;
  push: boolean;
  regions: (AreaOption & { scope?: string })[] | null;
};
export async function sosCapabilities(signal?: AbortSignal): Promise<SosCapabilities> {
  if (!url || !key) return { relay: false, push: false, regions: null };
  const result = await fetch(url + "/functions/v1/sos", {
    headers: { apikey: key },
    signal,
  });
  if (!result.ok)
    throw Error(
      "Message availability could not be checked. You can still call your contacts or try texting from your phone.",
    );
  const data = await result.json();
  return { relay: data.relay, push: data.push, regions: Array.isArray(data.regions) ? data.regions : null };
}
