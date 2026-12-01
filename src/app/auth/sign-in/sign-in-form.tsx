"use client";

import { useActionState } from "react";
import { signInAction, type AuthFormState } from "@/lib/auth/actions";

const initial: AuthFormState = { ok: false, message: "" };

export function SignInForm({ nextPath }: { nextPath: string }) {
  const [state, action, pending] = useActionState(signInAction, initial);

  return (
    <form action={action} className="mt-8 space-y-4">
      <input type="hidden" name="next" value={nextPath} />
      <label className="block text-sm">
        <span className="text-muted">Email</span>
        <input
          name="email"
          type="email"
          required
          autoComplete="email"
          className="mt-1 w-full rounded-[var(--radius-control)] border border-border bg-card px-3 py-2"
        />
      </label>
      <label className="block text-sm">
        <span className="text-muted">Password</span>
        <input
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className="mt-1 w-full rounded-[var(--radius-control)] border border-border bg-card px-3 py-2"
        />
      </label>
      {state.message ? (
        <p className={`text-sm ${state.ok ? "text-success" : "text-live"}`}>{state.message}</p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-[var(--radius-control)] bg-primary px-4 py-2 font-medium text-background disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
