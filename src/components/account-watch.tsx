"use client";

import { useEffect } from "react";

const cookieAccount = () => /(?:^|; )account=([^;]*)/.exec(document.cookie)?.[1] ?? "";

/**
 * All tabs of a browser share one login. When another tab logs out or logs in as somebody else,
 * this one reloads as soon as it is used again, so nothing is saved into the wrong account.
 */
export function AccountWatch({ userId }: { userId: string }) {
  useEffect(() => {
    let hadCookie = false;
    const check = () => {
      const now = cookieAccount();
      hadCookie ||= now !== "";
      if (now === userId) sessionStorage.removeItem("account-reload");
      // Logins from before this cookie existed have none, which is not a logout.
      if (now === userId || !hadCookie || document.visibilityState !== "visible") return;
      // Once per change: if the page still belongs to userId afterwards, the cookie is wrong.
      const change = `${userId} ${now}`;
      if (sessionStorage.getItem("account-reload") === change) return;
      sessionStorage.setItem("account-reload", change);
      location.reload();
    };
    check(); // Another tab may have logged in while this page was loading.
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [userId]);
  return null;
}
