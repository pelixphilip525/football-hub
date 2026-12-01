import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getServerEnv } from "@/lib/env";

/**
 * Cookie-based Supabase server client for App Router.
 */
export async function createSupabaseServerClient() {
  const env = getServerEnv();
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    throw new Error("Supabase server env is not configured");
  }

  const cookieStore = await cookies();

  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component — middleware will refresh sessions.
        }
      },
    },
  });
}

/**
 * Privileged server client using the secret key.
 * Use only for trusted admin/server operations — never in browser code.
 */
export function createSupabaseSecretClient() {
  const env = getServerEnv();
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = env.SUPABASE_SECRET_KEY;

  if (!url || !secret) {
    throw new Error("Supabase secret client env is not configured");
  }

  return createServerClient(url, secret, {
    cookies: {
      getAll() {
        return [];
      },
      setAll() {
        // no-op for privileged non-cookie usage
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
