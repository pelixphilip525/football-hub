import { getServerEnv } from "@/lib/env";
import { createSupabaseServerClient } from "./supabase/server";

export type AuthSessionSummary = {
  authenticated: boolean;
  userId: string | null;
  email: string | null;
};

/** Validate the current cookie session on the server. */
export async function getAuthSession(): Promise<AuthSessionSummary> {
  const env = getServerEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    return { authenticated: false, userId: null, email: null };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();

  if (error || !data.user) {
    return { authenticated: false, userId: null, email: null };
  }

  return {
    authenticated: true,
    userId: data.user.id,
    email: data.user.email ?? null,
  };
}

/** Require an authenticated user or throw. */
export async function requireAuthSession() {
  const session = await getAuthSession();
  if (!session.authenticated || !session.userId) {
    throw new Error("Authentication required");
  }
  return session;
}
