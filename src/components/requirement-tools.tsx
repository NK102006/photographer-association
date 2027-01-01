"use client";

import { useEffect, useRef } from "react";
import { markSeenAction } from "@/actions/requirements";
import { useT } from "./i18n-provider";

/** Opens WhatsApp with the text and this page's address, for sending to a group. */
export function ShareButton({ text }: { text: string }) {
  const t = useT();
  return (
    <button type="button" className="btn btn-quiet" onClick={() => {
      const url = window.location.origin + window.location.pathname;
      window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, "_blank", "noopener,noreferrer");
    }}>{t("req_share")}</button>
  );
}

/** Clears the bell once the list has really been shown, which a prefetched page has not. */
export function MarkSeen({ until }: { until: number }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    markSeenAction(until).catch(() => {}); // The bell simply stays until the next visit.
  }, [until]);
  return null;
}
