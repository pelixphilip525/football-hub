"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function TimezoneCapture() {
  const router = useRouter();
  useEffect(() => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("tz")) return;
    url.searchParams.set("tz", timeZone);
    router.replace(`${url.pathname}?${url.searchParams.toString()}`);
  }, [router]);
  return null;
}
