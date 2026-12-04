import Link from "next/link";
import { AuthFrame } from "@/components/shell/auth-frame";
import { SignInForm } from "./sign-in-form";

export const instant = false;

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;

  return (
    <AuthFrame title="Sign in" detail="Use your Football Hub account. Sessions stay on the existing authentication service.">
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
    </AuthFrame>
  );
}
