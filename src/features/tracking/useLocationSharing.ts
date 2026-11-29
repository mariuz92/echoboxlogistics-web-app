import { useCallback, useEffect, useRef, useState } from "react";
import { reportRiderLocation } from "./api";

const KEY = "echobox-share-location";
/** At most one report this often (the server keeps only the last position). */
export const MIN_GAP_MS = 20_000;

/** Whether it is time to send another position. */
export function shouldReport(lastSentAt: number | null, now: number, gapMs = MIN_GAP_MS): boolean {
  return lastSentAt === null || now - lastSentAt >= gapMs;
}

export type SharingState = "off" | "waiting" | "sharing" | "denied" | "unsupported" | "error";

function readChoice(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Lets a rider share their position with the guide while they are on the way. It is the rider's choice (off by
 * default, remembered on the device) and only runs while `onTheWay` is true and this screen is open: the browser
 * cannot track in the background. The server stores only the last position and deletes it when the trip ends.
 */
export function useLocationSharing(onTheWay: boolean) {
  const [enabled, setEnabledState] = useState<boolean>(readChoice);
  const [state, setState] = useState<SharingState>("off");
  const lastSent = useRef<number | null>(null);

  const setEnabled = useCallback((value: boolean) => {
    setEnabledState(value);
    try {
      window.localStorage.setItem(KEY, value ? "1" : "0");
    } catch {
      /* storage blocked: the choice lasts until the page is closed */
    }
  }, []);

  useEffect(() => {
    if (!enabled) return setState("off");
    if (!onTheWay) return setState("waiting");
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return setState("unsupported");

    setState("waiting");
    let stopped = false;
    const watch = navigator.geolocation.watchPosition(
      (position) => {
        if (stopped) return;
        const now = Date.now();
        if (!shouldReport(lastSent.current, now)) return;
        lastSent.current = now;
        reportRiderLocation(position.coords.latitude, position.coords.longitude, position.coords.accuracy)
          .then((stored) => !stopped && setState(stored ? "sharing" : "waiting"))
          .catch(() => !stopped && setState("error"));
      },
      (error) => {
        if (stopped) return;
        setState(error.code === error.PERMISSION_DENIED ? "denied" : "error");
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 },
    );
    return () => {
      stopped = true;
      lastSent.current = null;
      navigator.geolocation.clearWatch(watch);
    };
  }, [enabled, onTheWay]);

  return { enabled, setEnabled, state };
}
