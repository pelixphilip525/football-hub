export {
  getSupabaseConfigStatus,
  type SupabaseConfigStatus,
} from "./config";
export {
  getAuthSession,
  requireAuthSession,
  type AuthSessionSummary,
} from "./session";
export {
  requestPasswordRecovery,
  signInWithPassword,
  signOut,
  signUpWithPassword,
  type AuthActionResult,
} from "./services";
export { updateSession } from "./proxy";
export { createSupabaseBrowserClient } from "./supabase/browser";
export {
  createSupabaseSecretClient,
  createSupabaseServerClient,
} from "./supabase/server";
export {
  ensureUserProfile,
  getOwnUserProfile,
  getUserProfileIfOwned,
  type UserProfileRecord,
} from "./profiles";
