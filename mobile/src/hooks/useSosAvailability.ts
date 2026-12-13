import { useCallback, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { nativeSms } from "../lib/native-sms";
import type { SmsCapabilities } from "../lib/sms-permission";
import { sosCapabilities, type SosCapabilities } from "../lib/sos-client";

export function useSosAvailability() {
  const [sim, setSim] = useState<SmsCapabilities | null>(
    () => nativeSms?.capabilities() ?? null,
  );
  const [cloud, setCloud] = useState<SosCapabilities | null>(null);
  const [checking, setChecking] = useState(true);
  const refreshRef = useRef<(() => void) | null>(null);
  const refresh = useCallback(() => refreshRef.current?.(), []);

  useFocusEffect(useCallback(() => {
    let active = true;
    let request: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    function check() {
      clearTimeout(timeout);
      request?.abort();
      setSim(nativeSms?.capabilities() ?? null);
      setChecking(true);

      const current = new AbortController();
      request = current;
      timeout = setTimeout(() => current.abort(), 8000);
      void sosCapabilities(current.signal)
        .then((availability) => {
          if (active && request === current) setCloud(availability);
        })
        .catch(() => {
          if (active && request === current) setCloud(null);
        })
        .finally(() => {
          if (active && request === current) {
            clearTimeout(timeout);
            setChecking(false);
          }
        });
    }

    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    refreshRef.current = check;
    check();
    return () => {
      refreshRef.current = null;
      active = false;
      clearTimeout(timeout);
      request?.abort();
      listener.remove();
    };
  }, []));

  return { sim, setSim, cloud, checking, refresh };
}
