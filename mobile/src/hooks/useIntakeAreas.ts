import { useCallback, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { accountClient } from "../lib/supabase";
import { useConversationSync } from "./useConversationSync";

type IntakeArea = { id: string; name: string };

export function useIntakeAreas(session: Session | null) {
  const [areas, setAreas] = useState<IntakeArea[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    if (!session) return null;
    const result = await accountClient(session).rpc("vv2_scopes").abortSignal(signal);
    if (result.error) throw result.error;
    return result.data as IntakeArea[];
  }, [session]);
  const receive = useCallback((next: IntakeArea[] | null) => {
    setAreas(next);
    setError(false);
  }, []);
  const fail = useCallback(() => setError(true), []);
  const refresh = useConversationSync(load, receive, fail);
  return { areas, error, refresh };
}
