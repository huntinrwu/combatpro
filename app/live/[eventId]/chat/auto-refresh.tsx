"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Keeps the moderation list current without a reload.
export function ChatAutoRefresh({ seconds = 4 }: { seconds?: number }) {
  const router = useRouter();

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);

  return null;
}
