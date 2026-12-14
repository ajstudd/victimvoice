import { PrivateGate } from "./PrivateGate";
import { IncidentChat } from "./IncidentChat";
import { CaseTeam } from "./CaseTeam";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Switch, Platform, Linking } from "react-native";
import { router } from "expo-router";
import { Page, T, Button, Row, Field, Notice, Badge, colors, s } from "./ui";
import { useApp, uuid } from "../state/AppState";
import { recordSosClosure } from "../lib/sos-closure";
import { SOS_DISPATCH_WINDOW, usesCloudDispatch } from "../lib/create-sos";
import { smsAccess, type SmsAccess } from "../lib/sms-permission";
import { allowSms } from "../lib/native-sms";
import { normalizePhone } from "../lib/safety";
import { useSosAvailability } from "../hooks/useSosAvailability";
import {
  defaultSosPreferences,
  type SosRecord,
} from "../lib/sos-client";
import { accountClient } from "../lib/supabase";
import { useConversationSync } from "../hooks/useConversationSync";
import { AreaPicker } from "./AreaPicker";
import { confirmAction } from "../lib/confirm";
import { requestLocationAccess } from "../lib/actions";
export function SosSetup() {
  return (
    <PrivateGate>
      <SosSetupContent />
    </PrivateGate>
  );
}
function SosSetupContent() {
  const { vault, save, session } = useApp();
  const saved = { ...defaultSosPreferences, ...vault.sosPreferences };
  const [preferences, setPreferences] = useState(saved);
  const [saveError, setSaveError] = useState("");
  const [busy, setBusy] = useState(false);
  const { sim, setSim, cloud, checking, refresh } = useSosAvailability();
  const [smsFeedback, setSmsFeedback] = useState<SmsAccess | null>(null);
  const [smsError, setSmsError] = useState("");
  const [requestingSms, setRequestingSms] = useState(false);
  const [checkingLocation, setCheckingLocation] = useState(false);
  const [locationNotice, setLocationNotice] = useState("");
  const smsInFlight = useRef(false);
  const permission = sim?.permission ? smsAccess(sim) : smsFeedback ?? smsAccess(sim);
  const dirty = Object.keys(saved).some((key) => {
    const field = key as keyof typeof saved;
    return preferences[field] !== saved[field];
  });
  const primary = vault.contacts.find((contact) => contact.primary) ?? vault.contacts[0];

  async function savePreferences() {
    if (busy) return;
    setBusy(true);
    setSaveError("");
    try {
      const next = {
        ...preferences,
        alias: preferences.alias.trim(),
        callback: preferences.callback.trim() ? normalizePhone(preferences.callback) : "",
      };
      await save((v) => ({ ...v, sosPreferences: next }));
      setPreferences(next);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function changeLocationPreference(includeLocation: boolean) {
    if (busy || checkingLocation) return;
    setLocationNotice("");
    if (!includeLocation) {
      setPreferences((value) => ({ ...value, includeLocation: false }));
      return;
    }
    setCheckingLocation(true);
    try {
      if (await requestLocationAccess()) {
        setPreferences((value) => ({ ...value, includeLocation: true }));
      } else {
        setLocationNotice("Allow location in your phone settings to include it in SOS alerts.");
      }
    } catch {
      setLocationNotice("Location permission could not be checked. You can still send SOS alerts.");
    } finally {
      setCheckingLocation(false);
    }
  }

  return (
    <Page
      back
      title="Safety message setup"
      footer={
        <View style={{ gap: 6 }}>
          {saveError ? (
            <Notice text={saveError} tone="error" />
          ) : (
            <T kind="caption">
              {dirty ? "Unsaved changes" : saved.alias ? "Preferences saved on this device" : "Enter the name your contacts should see."}
            </T>
          )}
          <Button
            title="Save safety preferences"
            disabled={!preferences.alias.trim() || !dirty || checkingLocation}
            busy={busy}
            onPress={savePreferences}
          />
        </View>
      }
    >
      <T kind="title">Safety messages</T>
      <Row
        title="Trusted contacts"
        subtitle={primary ? `${primary.name} · ${vault.contacts.length} saved on this device` : "Add someone who should receive your texts."}
        icon="users"
        onPress={() =>
          primary
            ? router.push("/circle")
            : router.push({ pathname: "/contact", params: { from: "sos-setup" } })
        }
      />
      <T kind="caption">
        {session
          ? "Contacts and preferences are saved for this account on this phone."
          : "Contacts and preferences are saved in guest mode on this phone."}
      </T>
      <Field
        label="Name shown in your alert"
        value={preferences.alias}
        editable={!busy}
        maxLength={60}
        onChangeText={(alias) => setPreferences((p) => ({ ...p, alias }))}
      />
      <Field
        label="Your callback number (optional)"
        hint="Add a number if you want recipients of backup texts to call you back."
        value={preferences.callback}
        editable={!busy}
        keyboardType="phone-pad"
        maxLength={24}
        onChangeText={(callback) => setPreferences((p) => ({ ...p, callback }))}
      />
      <Row
        title="Send from this phone"
        subtitle={permission.message}
        icon="smartphone"
      />
      <T kind="caption">
        Direct texts need Android SMS permission and a default SMS SIM.
      </T>
      {Platform.OS === "android" && (
        <View style={{ gap: 12 }}>
          <Button
            title={sim?.permission ? "Check SIM SMS access" : "Allow SIM SMS"}
            tone="outline"
            busy={requestingSms}
            disabled={requestingSms}
            onPress={async () => {
              if (smsInFlight.current) return;
              smsInFlight.current = true;
              setRequestingSms(true);
              setSmsError("");
              try {
                const result = await allowSms();
                setSim(result.capabilities);
                setSmsFeedback(result);
              } catch (e) {
                setSmsError(
                  (e as Error).message ||
                    "Could not request SMS access. Open app settings → Permissions → SMS.",
                );
              } finally {
                smsInFlight.current = false;
                setRequestingSms(false);
              }
            }}
          />
          {requestingSms && (
            <T kind="caption">
              Waiting for Android’s permission response… No message will be
              sent.
            </T>
          )}
          {Boolean(smsError) && <Notice text={smsError} tone="error" />}
          {(permission.openSettings || Boolean(smsError)) && (
            <Button
              title="Open app permission settings"
              tone="outline"
              icon="settings"
              onPress={() =>
                void Linking.openSettings().catch(() =>
                  setSmsError(
                    "Could not open settings. Open your phone settings → Apps → Victim Voice → Permissions → SMS.",
                  ),
                )
              }
            />
          )}
        </View>
      )}
      <Row
        title="Backup SMS"
        subtitle={
          checking
            ? "Checking availability…"
            : cloud?.relay
              ? "Use the internet to send a backup text when your SIM cannot send. Sign-in is required."
              : cloud
                ? "Backup SMS is currently unavailable."
                : "Could not check Backup SMS. Check your connection and try again."
        }
        end={
          <Switch
            accessibilityLabel="Enable Backup SMS"
            value={preferences.relay}
            disabled={busy || (!preferences.relay && (checking || !cloud?.relay))}
            onValueChange={(relay) => setPreferences((p) => ({ ...p, relay }))}
            trackColor={{ true: colors.jade }}
          />
        }
      />
      {!session && cloud?.relay && (
        <>
          <T kind="caption">
            Signing in opens a separate private space. Your guest contacts and preferences stay in guest mode on this phone.
          </T>
          <Button title="Sign in for Backup SMS" tone="outline" onPress={() => router.push("/login")} />
        </>
      )}
      <Button
        title="Check message availability"
        icon="refresh-cw"
        tone="outline"
        busy={checking}
        onPress={refresh}
      />
      <Row
        title="Include location in SOS alerts"
        subtitle="Use a fresh location when available for Get help and shake or drop alerts."
        icon="map-pin"
        end={
          <Switch
            accessibilityLabel="Include location in SOS alerts"
            value={preferences.includeLocation === true}
            disabled={busy || checkingLocation}
            onValueChange={(value) => void changeLocationPreference(value)}
            trackColor={{ true: colors.jade }}
          />
        }
      />
      {locationNotice ? <Notice text={locationNotice} /> : null}
      <AreaPicker
        label="Area for responder routing"
        hint="Optional. Emergency routing uses reviewed coverage and a recent location."
        value={preferences.region}
        onChange={(region) => setPreferences((p) => ({ ...p, region }))}
        areas={cloud?.regions?.map((area) => ({ ...area, detail: area.detail || area.scope })) ?? null}
        error={!checking && !cloud?.regions}
        disabled={busy}
        noneLabel="No preferred area"
      />
      <Row
        title="Nearby emergency volunteers"
        subtitle={cloud?.push
          ? "Approved, on-duty volunteers can receive a request in an enabled area."
          : "Volunteer notifications are currently unavailable."}
        end={
          <Switch
            accessibilityLabel="Allow nearby responder offers"
            value={preferences.volunteers}
            disabled={busy || (!preferences.volunteers && (checking || !cloud?.push))}
            onValueChange={(volunteers) =>
              setPreferences((p) => ({ ...p, volunteers }))
            }
            trackColor={{ true: colors.jade }}
          />
        }
      />
      <Row
        title="Police routing"
        subtitle={cloud?.push
          ? "Available in areas with a verified police receiving team. You can always call 112."
          : "Automatic police routing is currently unavailable. You can always call 112."}
        end={
          <Switch
            accessibilityLabel="Allow verified police routing"
            value={preferences.police}
            disabled={busy || (!preferences.police && (checking || !cloud?.push))}
            onValueChange={(police) =>
              setPreferences((p) => ({ ...p, police }))
            }
            trackColor={{ true: colors.jade }}
          />
        }
      />
      <Button
        title="Back to Get help"
        tone="outline"
        onPress={() => router.dismissTo("/help")}
      />
    </Page>
  );
}
export function ActiveSos() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);
  const { vault, save, session } = useApp();
  const event = vault.sos;
  const [message, setMessage] = useState("");
  const [cloud, setCloud] = useState<SosRecord | null>(null);
  const id = event?.id;
  const closing = useRef(false);
  const closure = vault.sosClosures?.find((entry) => entry.id === id);
  const queuedForDesk = Boolean(event && (event.deskRequested || usesCloudDispatch(event.preferences)));
  const dispatchExpired = Boolean(event && now - event.createdAt >= SOS_DISPATCH_WINDOW);

  const close = useCallback(async (status: "cancelled" | "resolved") => {
    if (!id || closing.current) return;
    closing.current = true;
    setMessage("");
    try {
      await save((v) => recordSosClosure(v, id, status, Boolean(session), Date.now(), uuid));
    } catch (error) {
      setMessage((error as Error).message || "Could not close the request on this phone.");
    } finally {
      closing.current = false;
    }
  }, [id, save, session]);
  async function shareWithDesk() {
    if (!session || !event || Date.now() - event.createdAt >= SOS_DISPATCH_WINDOW) return;
    try {
      await save((v) => {
        if (v.sos?.id !== event.id || v.sos.status !== "active") return v;
        return { ...v, sos: { ...v.sos, deskRequested: true } };
      });
    } catch (error) {
      setMessage((error as Error).message || "Could not queue the request for the Emergency desk.");
    }
  }

  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!id || !session || !event?.cloudCreated) return null;
      const client = accountClient(session);
      const r = await client.rpc("vv_sos_read", { p_id: id }).abortSignal(signal);
      if (r.error) throw r.error;
      const record = r.data as SosRecord;
      if (record.status === "resolved") {
        const updates = await client.rpc("vv_sos_resolution_updates", { p_id: id }).abortSignal(signal);
        if (!updates.error) record.resolution_updates = updates.data;
      }
      return record;
    },
    [id, session, event?.cloudCreated],
  );
  const receive = useCallback((value: SosRecord | null) => setCloud(value), []);
  const failed = useCallback(
    (e: unknown) => setMessage((e as Error).message),
    [],
  );
  const refresh = useConversationSync(load, receive, failed);
  return (
    <Page back title="Safety request" onRefresh={refresh}>
      <Badge
        label={
          event?.status === "active"
            ? "Safety request active"
            : event?.status === "resolved"
              ? "Safety request resolved"
              : event?.status === "cancelled" ? "Safety request cancelled" : "Safety request"
        }
      />
      <T kind="title">{event?.status === "resolved" ? "Request resolved" : "Safety request status"}</T>
      {!event ? (
        <>
          <T>No safety request is active.</T>
          <Button title="Open help" onPress={() => router.replace("/help")} />
        </>
      ) : (
        <>
          <T kind="caption">
            Reference {event.id.slice(0, 8)} ·{" "}
            {new Date(event.createdAt).toLocaleString()}
          </T>
          {event.cloudCreated ? (
            <Notice tone="success" text="Request recorded in the Emergency desk." />
          ) : event.status === "active" && (
            <View style={s.panel}>
              <T kind="heading">Emergency desk</T>
              <T>
                {queuedForDesk && session
                  ? dispatchExpired
                    ? "The desk submission window expired before a server confirmation."
                    : "Waiting for the server to confirm this request."
                  : "This request is on your phone."}
              </T>
              {session && !queuedForDesk && !dispatchExpired && (
                <Button title="Share this request with the Emergency desk" tone="outline"
                  onPress={() => confirmAction(
                    "Share with the Emergency desk?",
                    "Authorized coordinators will be able to review this request and any included location. Your trusted contact details stay on your phone.",
                    () => void shareWithDesk(),
                  )} />
              )}
            </View>
          )}
          {(event.location || event.preferences.includeLocation) && (
            <T kind="caption">
              {event.location ? "Location added to the alert." : "A fresh location was unavailable. The alert went ahead without it."}
            </T>
          )}
          {event.contacts.map((c) => {
            const remote = cloud?.recipients?.find((r) => r.id === c.id);
            const update = closure?.contacts.find((entry) => entry.id === c.id);
            const backupUpdate = cloud?.resolution_updates?.find((entry) =>
              entry.channel === "sms" && entry.contact_id === c.id,
            );
            return (
              <View key={c.id} style={s.panel}>
                <T kind="label">{c.name}</T>
                <T>SIM: {c.state === "ready" ? "preparing" : c.state}</T>
                {remote && remote.state.startsWith("relay_") && (
                  <T>
                    Backup SMS: {remote.state.slice(6).replaceAll("_", " ")}
                  </T>
                )}
                {update && update.update !== "skipped" && (update.reached || update.update !== "ready") && (
                  <T>Resolution text · {update.update === "ready" ? "waiting to send" : update.update}</T>
                )}
                {backupUpdate && (
                  <T>Resolution text · {backupUpdate.status === "accepted" ? "sent to provider" : backupUpdate.status}</T>
                )}
              </View>
            );
          })}
          {event.contacts.length > 0 && (
            <Notice text="Sent/accepted is not the same as delivery or a person responding. Missing delivery reports stay unknown; they do not trigger repeated automatic sends." />
          )}
          {(event.preferences.volunteers || event.preferences.police) && (
            <View style={s.panel}>
              <T kind="heading">Nearby response</T>
              <T>
                {cloud
                  ? `${cloud.offers} offers · ${cloud.accepted} acknowledged`
                  : "Checking nearby help status…"}
              </T>
              <T>
                Police:{" "}
                {cloud?.routing?.replaceAll("_", " ") || "not confirmed"}
              </T>
              <T kind="caption">
                A map listing or successful push handoff does not confirm police
                response or arrival.
              </T>
            </View>
          )}
          {event.cloudCreated && <CaseTeam eventId={event.id} />}
          {cloud?.chat_allowed && (
            <IncidentChat key={event.id} eventId={event.id} owner />
          )}
          {event.closePending && (
            <Notice text="Closed on this phone. We’ll retry the server update when the app can reconnect." />
          )}
          {closure?.server === "confirmed" && !event.closePending && (
            <Notice text="The server confirmed the request is closed." />
          )}
          {closure?.server === "expired" && (
            <Notice text="The server update could not be confirmed before it expired." />
          )}
          {event.status === "resolved" && !event.closePending && closure?.server === "device" && (
            <Notice text="Resolved on this phone. Resolution texts use your SIM." />
          )}
          {event.status === "resolved" && Boolean(cloud?.resolution_updates?.some((entry) => entry.channel === "push")) && (
            <T kind="caption">
              Responder updates · {cloud?.resolution_updates?.filter((entry) => entry.channel === "push" && entry.status === "accepted").length ?? 0}
              {" "}sent to provider · {cloud?.resolution_updates?.filter((entry) => entry.channel === "push").length ?? 0} total
            </T>
          )}
          {event.status === "active" && event.cloudError && <Notice text={event.cloudError} tone="error" />}
          {event.status === "active" && dispatchExpired && (
            <Notice text="The five-minute dispatch window has expired. No new automatic messages will be started for this request." />
          )}
          <Button
            title="Call 112"
            tone="coral"
            icon="phone"
            onPress={() => {
              void Linking.openURL("tel:112").catch(() =>
                setMessage("Could not open the dialer."),
              );
            }}
          />
          {event.status === "active" && (
            <>
              <Button
                title="I'm safe · Resolve request"
                icon="check-circle"
                onPress={() =>
                  confirmAction(
                    "Resolve this safety request?",
                    "This stops pending dispatch and sends a resolution update to contacts and responders who were alerted.",
                    () => void close("resolved"),
                  )
                }
              />
              <Button
                title="Cancel this request"
                tone="outline"
                onPress={() =>
                  confirmAction(
                    "Cancel this request?",
                    "Future pending dispatch is stopped where cancellation reaches the server. Messages already sent remain with their recipients.",
                    () => {
                      void close("cancelled");
                    },
                  )
                }
              />
            </>
          )}
          <Button
            title="Back to help actions"
            tone="outline"
            onPress={() => router.replace("/help")}
          />
        </>
      )}
      {Boolean(message) && <Notice text={message} tone="error" />}
    </Page>
  );
}
