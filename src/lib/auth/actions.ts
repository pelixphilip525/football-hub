"use server";

import { redirect } from "next/navigation";
import { getServerEnv } from "@/lib/env";
import {
  requestPasswordRecovery,
  signInWithPassword,
  signOut,
  signUpWithPassword,
} from "./services";
import { getAuthSession } from "./session";
import { ensureUserProfile } from "./profiles";

function formString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export type AuthFormState = {
  ok: boolean;
  message: string;
};

export async function registerAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const email = formString(formData, "email");
  const password = formString(formData, "password");
  const displayName = formString(formData, "displayName") || undefined;

  if (!email || password.length < 8) {
    return { ok: false, message: "Valid email and password (8+ chars) required" };
  }

  const result = await signUpWithPassword(email, password);
  if (!result.ok) return result;

  const session = await getAuthSession();
  if (session.authenticated && session.userId) {
    await ensureUserProfile(session.userId, displayName ?? session.email);
    redirect("/profile");
  }

  return {
    ok: true,
    message:
      "Registration submitted. If email confirmation is enabled, confirm before signing in.",
  };
}

export async function signInAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const email = formString(formData, "email");
  const password = formString(formData, "password");
  const next = formString(formData, "next") || "/profile";

  if (!email || !password) {
    return { ok: false, message: "Email and password required" };
  }

  const result = await signInWithPassword(email, password);
  if (!result.ok) return result;

  const session = await getAuthSession();
  if (!session.authenticated || !session.userId) {
    return { ok: false, message: "Sign-in succeeded but session was not established" };
  }

  await ensureUserProfile(session.userId, session.email);
  redirect(next.startsWith("/") ? next : "/profile");
}

export async function signOutAction(): Promise<void> {
  await signOut();
  redirect("/auth/sign-in");
}

export async function recoverPasswordAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const email = formString(formData, "email");
  if (!email) return { ok: false, message: "Email required" };

  const env = getServerEnv();
  const redirectTo = `${env.NEXT_PUBLIC_APP_URL}/auth/sign-in`;
  return requestPasswordRecovery(email, redirectTo);
}
