import Link from "next/link";
import { SignInForm } from "./sign-in-form";

export const instant = false;

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-16">
      <h1 className="font-display text-3xl tracking-tight">Sign in</h1>
      <p className="mt-2 text-sm text-muted">
        Football Hub authentication test surface (Phase 2).
      </p>
      <SignInForm nextPath={params.next || "/profile"} />
      <p className="mt-6 text-sm text-muted">
        Need an account?{" "}
        <Link className="text-primary underline-offset-4 hover:underline" href="/auth/sign-up">
          Register
        </Link>
        {" · "}
        <Link className="text-primary underline-offset-4 hover:underline" href="/auth/recover">
          Recover password
        </Link>
      </p>
    </main>
  );
}
