"use client";

import { useActionState } from "react";
import { recoverPasswordAction, type AuthFormState } from "@/lib/auth/actions";

const initial: AuthFormState = { ok: false, message: "" };

export function RecoverForm() {
  const [state, action, pending] = useActionState(recoverPasswordAction, initial);

  return (
    <form action={action} className="mt-8 space-y-4">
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
      {state.message ? (
        <p className={`text-sm ${state.ok ? "text-success" : "text-live"}`}>{state.message}</p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-[var(--radius-control)] bg-primary px-4 py-2 font-medium text-background disabled:opacity-60"
      >
        {pending ? "Sending…" : "Send recovery email"}
      </button>
    </form>
  );
}
