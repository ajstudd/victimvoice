import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { useApp } from "../state/AppState";
import { accountClient } from "../lib/supabase";
import { nativeSms } from "../lib/native-sms";
import {
  needsSosClosureWork,
  originalSmsHandedOff,
  SOS_CLOSURE_SYNC_WINDOW,
  SOS_RESOLUTION_WINDOW,
  type SosClosure,
  type SosClosureContact,
} from "../lib/sos-closure";
import { sosResolutionText } from "../../../shared/sos";

async function findOriginalHandoff(contact: SosClosureContact) {
  if (!nativeSms) return contact.reached;
  try {
    const attempt = await nativeSms.getAttemptAsync(contact.originalAttemptId);
    if (attempt.status === "missing") return contact.reached;
    return originalSmsHandedOff(attempt.status, attempt.acceptedParts);
  } catch {
    return contact.reached;
  }
}

async function checkOrSendUpdate(
  closure: SosClosure,
  contact: SosClosureContact,
  maySend: () => boolean,
): Promise<SosClosureContact> {
  if (contact.update === "ready" && !contact.reached) return { ...contact, update: "skipped" };
  if (!nativeSms) return { ...contact, update: "unavailable" };
  if (contact.update !== "ready" && contact.update !== "submitted" && contact.update !== "sent")
    return contact;

  const attempt = await nativeSms.getAttemptAsync(contact.attemptId);
  if (attempt.status !== "missing") return { ...contact, update: attempt.status };
  if (contact.update !== "ready") return contact;

  const { supported, permission, defaultSim } = nativeSms.capabilities();
  if (!supported) return { ...contact, update: "unavailable" };
  if (!permission || !defaultSim || !maySend()) return contact;
  const sent = await nativeSms.sendAsync(
    contact.attemptId,
    contact.phone,
    sosResolutionText(closure.id, closure.alias),
  );
  return { ...contact, update: sent.status };
}

export function SosClosureWorker({ closure }: { closure: SosClosure }) {
  const { save, session } = useApp();
  const current = useRef({ closure, save, session });
  useEffect(() => {
    current.current = { closure, save, session };
  }, [closure, save, session]);

  useEffect(() => {
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    const active = () => !stopped && (AppState.currentState === "active" || !AppState.currentState);

    async function cycle() {
      if (!active() || running) return;
      running = true;
      let retry = true;
      let retryDelay = 5000;
      try {
        const latest = current.current;
        const update = { ...latest.closure };
        const age = Date.now() - update.closedAt;
        const notify = update.status === "resolved" && age < SOS_RESOLUTION_WINDOW;
        if (notify && update.contacts.some((contact) => contact.update === "ready")) {
          update.contacts = await Promise.all(update.contacts.map(async (contact) => ({
            ...contact,
            reached: contact.update === "ready" ? await findOriginalHandoff(contact) : contact.reached,
          })));
        }

        if (update.server === "pending" && age >= SOS_CLOSURE_SYNC_WINDOW)
          update.server = "expired";
        if (update.server === "pending" && latest.session && active()) {
          request = new AbortController();
          const timeout = setTimeout(() => request?.abort(), 8000);
          try {
            const result = await accountClient(latest.session).rpc("vv_sos_close_from_device", {
              p_id: update.id,
              p_status: update.status,
              p_native_handoffs: notify ? update.contacts.filter((contact) => contact.reached).map((contact) => contact.id) : [],
              p_notify: notify,
            }).abortSignal(request.signal);
            if (result.error) throw result.error;
            update.status = result.data.status;
            update.server = result.data.cloud ? "confirmed" : "device";
            update.cloudRelay = Boolean(result.data.relay);
          } catch {
            // Keep the closure queued in this account's vault.
            retryDelay = 15000;
          } finally {
            clearTimeout(timeout);
            request = undefined;
          }
        }

        if (!active()) return;
        if (update.cloudRelay || update.status !== "resolved") {
          update.contacts = [];
        } else if (!notify) {
          update.contacts = update.contacts.map((contact) => ({
            ...contact,
            phone: "",
            update: contact.update === "ready"
              ? (contact.reached ? "unavailable" : "skipped")
              : contact.update === "submitted" ? "unknown" : contact.update,
          }));
        } else if (update.server !== "pending" || !update.mayUseRelay) {
          const contacts: SosClosureContact[] = [];
          for (const contact of update.contacts) {
            if (!active()) return;
            contacts.push(await checkOrSendUpdate(update, contact, active));
          }
          update.contacts = contacts;
        }
        if (!active()) return;
        await latest.save((vault) => ({
          ...vault,
          sosClosures: vault.sosClosures?.map((entry) => entry.id === update.id ? update : entry),
          sos: vault.sos?.id === update.id
            ? {
                ...vault.sos,
                status: update.status,
                closePending: update.server === "pending",
                cloudCreated: vault.sos.cloudCreated || update.server === "confirmed",
              }
            : vault.sos,
        }));
        retry = needsSosClosureWork(update) && (
          update.server === "pending" || age < SOS_RESOLUTION_WINDOW
        );
      } catch {
        retryDelay = 15000;
      } finally {
        running = false;
        if (!stopped && retry) timer = setTimeout(() => void cycle(), retryDelay);
      }
    }
    const resume = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      clearTimeout(timer);
      void cycle();
    });
    // Let a native send already crossing the bridge record its handoff first.
    timer = setTimeout(() => void cycle(), 750);
    return () => {
      stopped = true;
      request?.abort();
      clearTimeout(timer);
      resume.remove();
    };
  }, [closure.id]);
  return null;
}
