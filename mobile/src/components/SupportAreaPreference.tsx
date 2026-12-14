import { useState } from "react";
import { router } from "expo-router";
import type { Session } from "@supabase/supabase-js";
import { supportAreaPreference, supportAreaPreferenceKey } from "../../../shared/area-search";
import { useIntakeAreas } from "../hooks/useIntakeAreas";
import { cloudError, supabase } from "../lib/supabase";
import { useApp } from "../state/AppState";
import { AreaPicker } from "./AreaPicker";
import { PrivateGate } from "./PrivateGate";
import { Button, Notice, Page, T } from "./ui";

export function SupportAreaSettings() {
  const { session } = useApp();
  return (
    <PrivateGate>
      {session ? (
        <SupportAreaPreference key={session.user.id} session={session} />
      ) : (
        <Page back title="Support area">
          <Button title="Sign in" onPress={() => router.replace("/login")} />
        </Page>
      )}
    </PrivateGate>
  );
}

export function SupportAreaPreference({ session, prompt = false }: { session: Session; prompt?: boolean }) {
  const [areaId, setAreaId] = useState(() => supportAreaPreference(session.user.user_metadata) ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const intake = useIntakeAreas(session, "support_location");
  const selected = intake.areas?.some(({ id }) => id === areaId) ?? false;

  async function save(id: string, skip = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const current = await supabase.auth.getSession();
      if (current.data.session?.user.id !== session.user.id) return;
      const result = await supabase.auth.updateUser({ data: { [supportAreaPreferenceKey]: id } });
      if (result.error && !skip) throw result.error;
      router.replace("/settings");
    } catch (cause) {
      if (skip) router.replace("/settings");
      else setError(cloudError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page back title="Support area">
      <T kind="title">{prompt ? "Where would you like support?" : "Your support area"}</T>
      <T>Choose an area to prefill future support requests. You can change it for each request.</T>
      <AreaPicker label="Support area (optional)" areas={intake.areas} value={areaId} onChange={setAreaId}
        error={intake.error} onRetry={intake.refresh} disabled={busy} noneLabel="Clear area" />
      {error ? <Notice text={error} tone="error" /> : null}
      <Button title={prompt ? "Save and continue" : "Save support area"} onPress={() => void save(areaId)}
        busy={busy} disabled={prompt ? !selected : Boolean(areaId && !selected)} />
      {prompt && <Button title="Skip for now" tone="outline" disabled={busy} onPress={() => void save("", true)} />}
    </Page>
  );
}
