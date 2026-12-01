import Link from "next/link";
import { RecoverForm } from "./recover-form";

export const instant = false;

export default function RecoverPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-16">
      <h1 className="font-display text-3xl tracking-tight">Password recovery</h1>
      <p className="mt-2 text-sm text-muted">
        Sends a Supabase recovery email when Auth email delivery is configured.
      </p>
      <RecoverForm />
      <p className="mt-6 text-sm text-muted">
        <Link className="text-primary underline-offset-4 hover:underline" href="/auth/sign-in">
          Back to sign in
        </Link>
      </p>
    </main>
  );
}
