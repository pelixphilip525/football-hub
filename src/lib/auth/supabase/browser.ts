"use client";

import { createBrowserClient } from "@supabase/ssr";

/**
 * Browser Supabase client (publishable key only).
 * Never import server secrets into this module.
 */
export function createSupabaseBrowserClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    throw new Error("Supabase browser env is not configured");
  }

  return createBrowserClient(url, key);
}
