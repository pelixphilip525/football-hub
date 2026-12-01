import { createSupabaseServerClient } from "./supabase/server";

export type AuthActionResult = {
  ok: boolean;
  message: string;
};

/** Email/password sign-in foundation. */
export async function signInWithPassword(
  email: string,
  password: string,
): Promise<AuthActionResult> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return { ok: false, message: error.message };
  }
  return { ok: true, message: "Signed in" };
}

/** Email/password registration foundation. */
export async function signUpWithPassword(
  email: string,
  password: string,
): Promise<AuthActionResult> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signUp({ email, password });
  if (error) {
    return { ok: false, message: error.message };
  }
  return { ok: true, message: "Registration submitted" };
}

/** Password recovery email foundation. */
export async function requestPasswordRecovery(
  email: string,
  redirectTo?: string,
): Promise<AuthActionResult> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo,
  });
  if (error) {
    return { ok: false, message: error.message };
  }
  return { ok: true, message: "Password recovery email requested" };
}

export async function signOut(): Promise<AuthActionResult> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signOut();
  if (error) {
    return { ok: false, message: error.message };
  }
  return { ok: true, message: "Signed out" };
}
