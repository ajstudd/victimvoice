import React, { useEffect, useRef, useState } from "react";
import { View, Pressable, Switch } from "react-native";
import { router } from "expo-router";
import {
  Page,
  T,
  Field,
  Button,
  Notice,
  Row,
  Icon,
  Badge,
  s,
  colors,
} from "./ui";
import { useApp, uuid } from "../state/AppState";
import { confirmAction } from "../lib/confirm";
import {
  journeyAlertNotice,
  requestJourneyAlert,
  requireJourneyAlertService,
  type JourneyAlert,
} from "../lib/journey-checkin";
import { validateSosContacts } from "../../../shared/sos";
import { JourneyLiveControls } from "./JourneyLive";
export function Journey() {
  const { vault, save, ready, session } = useApp();
  const [destination, setDestination] = useState("");
  const [duration, setDuration] = useState(30);
  const [notify, setNotify] = useState(false);
  const [alertName, setAlertName] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const journey = vault.journey;
  const alert = journey?.alert;
  const name = alertName ?? vault.sosPreferences?.alias ?? "";
  const alertState = alert?.status?.state;
  const remaining = journey
    ? Math.max(0, Math.ceil((journey.deadline - now) / 1000))
    : 0;
  async function run(fn: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      await fn();
      setNow(Date.now());
    } catch (e) {
      setMessage(
        (e as Error).message ||
          "Could not save this check-in. Please try again.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function updateAlert(current: JourneyAlert, action: "arm" | "status" | "extend") {
    const status = await requestJourneyAlert(session, current, action);
    if (!status) {
      setMessage(current.status
        ? "The server no longer has this check-in. You can end the timer."
        : "The server has no record of this alert yet. Retry setup or end this check-in.");
      return;
    }
    await save((v) => {
      if (v.journey?.alert?.id !== current.id) return v;
      return {
        ...v,
        journey: {
          ...v.journey,
          deadline: Date.parse(status.deadline),
          alert: { ...current, status },
        },
      };
    });
    if (action === "extend" && status.deadline === current.status?.deadline)
      setMessage("The deadline has passed or the alert has ended. The server did not extend it.");
  }
  async function start() {
    let pending: JourneyAlert | undefined;
    if (notify) {
      if (!session) throw Error("Sign in to turn on check-in texts.");
      if (!name.trim()) throw Error("Enter the name your contacts know you by.");
      const contacts = validateSosContacts(vault.contacts.filter((contact) => selected.includes(contact.id)));
      await requireJourneyAlertService(session);
      pending = { id: uuid(), name: name.trim(), minutes: duration, contacts };
    }
    // Persist the request ID before going online so setup can be reconciled after a lost reply or restart.
    await save((v) => {
      if (v.journey) throw Error("Finish your current check-in before starting another.");
      return {
        ...v,
        journey: { deadline: Date.now() + duration * 60_000, destination: destination.trim(), alert: pending },
      };
    });
    if (pending) await updateAlert(pending, "arm");
  }
  async function extend() {
    if (alert) {
      await updateAlert(alert, "extend");
      return;
    }
    await save((v) => ({
      ...v,
      journey: v.journey && {
        ...v.journey,
        deadline: Math.max(Date.now(), v.journey.deadline) + 15 * 60_000,
      },
    }));
  }
  async function finish() {
    const result = alert && await requestJourneyAlert(session, alert, "close").catch(() => {
      throw Error("The server could not confirm the check-in ended. Reconnect and try again. Scheduled texts may still go out.");
    });
    await save((v) => ({
      ...v,
      journey: undefined,
      liveJourney: v.liveJourney
        ? { ...v.liveJourney, stopping: true }
        : undefined,
    }));
    setNotify(false);
    setSelected([]);
    setAlertName(null);
    setMessage(result?.state === "missed"
      ? "Check-in ended. Texting had already started and some contacts may receive a message."
      : "Your check-in is finished.");
  }
  return (
    <Page back title="Journey companion">
      <View style={{ gap: 8 }}>
        <Badge label={alert ? "Check-in with contact texts" : "Journey check-in"} />
        <T kind="title">Plan your{"\n"}check in.</T>
        <T>Set a check-in time and choose whether to share your location.</T>
      </View>
      <JourneyLiveControls />
      {journey ? (
        <>
          <View
            style={[
              s.panel,
              {
                backgroundColor: colors.sage,
                alignItems: "center",
                paddingVertical: 30,
                gap: 18,
              },
            ]}
          >
            <View
              style={{
                width: 60,
                height: 60,
                borderRadius: 30,
                backgroundColor: colors.paper,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon
                name={remaining ? "navigation" : "clock"}
                color={colors.jade}
                size={26}
              />
            </View>
            <T kind="label" color={colors.jade}>
              {alert && !alertState ? "Unconfirmed check-in time" : remaining ? "Your next check-in" : "Your check-in is due"}
            </T>
            <T
              kind="title"
              style={{
                fontSize: 64,
                lineHeight: 76,
                fontVariant: ["tabular-nums"],
              }}
            >
              {Math.floor(remaining / 60)
                .toString()
                .padStart(2, "0")}
              :{(remaining % 60).toString().padStart(2, "0")}
            </T>
            <T kind="heading" style={{ textAlign: "center" }}>
              {journey.destination || "Your journey"}
            </T>
            <T kind="caption">
              Check-in at{" "}
              {new Date(journey.deadline).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </T>
          </View>
          {alert && (
            <>
              <Notice text={journeyAlertNotice(alert, remaining > 0)} />
              <T kind="caption">Selected contacts · {alert.contacts.map((contact) => contact.name).join(", ")}</T>
              {alert.status?.state === "missed" && (
                <T kind="caption">{alert.status.submitted} accepted by SMS provider · {alert.status.failed} rejected</T>
              )}
              <Row title="Check alert status" icon="refresh-cw" onPress={() => run(() => updateAlert(alert, "status"))} />
              {!alertState && (
                <Row title="Retry text alert setup" icon="message-circle" onPress={() => run(() => updateAlert(alert, "arm"))} />
              )}
            </>
          )}
          <Button
            title="I've arrived · Finish check-in"
            icon="check-circle"
            busy={busy}
            onPress={() => run(finish)}
          />
          <Button
            title="Give me 15 more minutes"
            tone="outline"
            icon="clock"
            disabled={busy || Boolean(alert && !(alertState === "armed" && remaining))}
            onPress={() => run(extend)}
          />
          <Row
            title="End this check-in"
            icon="x-circle"
            onPress={() => {
              if (!busy)
                confirmAction(
                  "End this check-in?",
                  alert ? "Connect to the internet to stop any texts the server has yet to send." : "This removes your local timer.",
                  () => run(finish),
                );
            }}
          />
        </>
      ) : (
        <>
          <View
            style={[
              s.panel,
              {
                backgroundColor: colors.field,
                borderWidth: 1,
                borderColor: colors.line,
                gap: 20,
              },
            ]}
          >
            <Field
              label="Where are you headed? (optional)"
              placeholder="A place, or just a name for this journey"
              value={destination}
              onChangeText={setDestination}
              maxLength={150}
            />
            <T kind="label">Check in after</T>
            <View style={s.row}>
              {[15, 30, 60].map((m) => (
                <Pressable
                  key={m}
                  accessibilityRole="button"
                  accessibilityState={{ selected: duration === m }}
                  onPress={() => setDuration(m)}
                  style={{
                    flex: 1,
                    minHeight: 56,
                    padding: 10,
                    borderRadius: 16,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: duration === m ? colors.ink : colors.lilac,
                  }}
                >
                  <T
                    kind="label"
                    color={duration === m ? colors.paper : colors.ink}
                  >
                    {m} min
                  </T>
                </Pressable>
              ))}
            </View>
            <View style={s.between}>
              <T kind="label" style={{ flex: 1 }}>Text trusted contacts if I miss my check-in</T>
              <Switch
                accessibilityLabel="Text trusted contacts if I miss my check-in"
                value={notify}
                onValueChange={setNotify}
                disabled={busy}
                trackColor={{ true: colors.jade }}
              />
            </View>
            {notify && (
              <>
                {!session ? (
                  <Row title="Sign in to turn on check-in texts" icon="log-in" onPress={() => router.push("/login")} />
                ) : vault.contacts.length ? (
                  <>
                    <Field label="Name in the text" value={name} onChangeText={setAlertName} maxLength={60} />
                    <T kind="label">Choose up to five contacts</T>
                    {vault.contacts.map((contact) => {
                      const checked = selected.includes(contact.id);
                      return (
                        <Pressable
                          key={contact.id}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked, disabled: busy || (!checked && selected.length >= 5) }}
                          disabled={busy || (!checked && selected.length >= 5)}
                          style={[s.between, { minHeight: 44 }]}
                          onPress={() => setSelected((ids) => {
                            if (ids.includes(contact.id)) return ids.filter((id) => id !== contact.id);
                            return ids.length < 5 ? [...ids, contact.id] : ids;
                          })}
                        >
                          <T>{contact.name}</T>
                          <Icon name={checked ? "check-square" : "square"} color={colors.jade} />
                        </Pressable>
                      );
                    })}
                    <T kind="caption">
                      The server saves your deadline and selected numbers so it can text them even if your phone goes offline. Your destination stays on your phone.
                    </T>
                  </>
                ) : (
                  <Row title="Add a trusted contact" icon="user-plus" onPress={() => router.push("/contact")} />
                )}
              </>
            )}
            <Button
              title={notify ? "Start with contact texts" : "Start my check-in"}
              icon="navigation"
              busy={busy}
              disabled={!ready || (notify && (!session || !name.trim() || !selected.length))}
              onPress={() => run(start)}
            />
          </View>
        </>
      )}
      {!alert && !notify && (
        <Notice text="An on-device timer sends no reminders or contact alerts. After a restart, reopen Victim Voice to see the time left or that your check-in is due." />
      )}
      <Row
        title="Reach my people"
        subtitle="Open calling or prepare a message yourself"
        icon="users"
        onPress={() => router.push("/help")}
      />
      {Boolean(message) && <Notice text={message} />}
    </Page>
  );
}
