import Link from "next/link";
import { SignUpForm } from "./sign-up-form";

export const instant = false;

export default function SignUpPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-16">
      <h1 className="font-display text-3xl tracking-tight">Create account</h1>
      <p className="mt-2 text-sm text-muted">
        Dedicated test registration for Phase 2 authentication validation.
      </p>
      <SignUpForm />
      <p className="mt-6 text-sm text-muted">
        Already registered?{" "}
        <Link className="text-primary underline-offset-4 hover:underline" href="/auth/sign-in">
          Sign in
        </Link>
      </p>
    </main>
  );
}
