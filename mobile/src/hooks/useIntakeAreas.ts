import { useCallback, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { accountClient } from "../lib/supabase";
import { useConversationSync } from "./useConversationSync";

import type { AreaOption } from "../../../shared/area-search";

export function useIntakeAreas(session: Session | null, kind: "support_location" | "volunteer") {
  const [areas, setAreas] = useState<AreaOption[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    if (!session) return null;
    const result = await accountClient(session).rpc("vv2_intake_areas", { p_kind: kind }).abortSignal(signal);
    if (result.error) throw result.error;
    return result.data as AreaOption[];
  }, [session, kind]);
  const receive = useCallback((next: AreaOption[] | null) => {
    setAreas(next);
    setError(false);
  }, []);
  const fail = useCallback(() => setError(true), []);
  const refresh = useConversationSync(load, receive, fail);
  return { areas, error, refresh };
}
