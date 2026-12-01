import { hasSupabaseConfig } from "@/lib/env";
import { getServerEnv } from "@/lib/env";

export type SupabaseConfigStatus = {
  configured: boolean;
  hasUrl: boolean;
  hasPublishableKey: boolean;
  hasSecretKey: boolean;
  passwordRecoveryReady: boolean;
};

/** Non-secret Supabase configuration status. */
export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  const env = getServerEnv();
  const hasUrl = Boolean(env.NEXT_PUBLIC_SUPABASE_URL);
  const hasPublishableKey = Boolean(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  const hasSecretKey = Boolean(env.SUPABASE_SECRET_KEY);

  return {
    configured: hasSupabaseConfig(),
    hasUrl,
    hasPublishableKey,
    hasSecretKey,
    // Recovery emails require project URL + publishable key; redirect URL set in Supabase dashboard
    passwordRecoveryReady: hasUrl && hasPublishableKey,
  };
}
