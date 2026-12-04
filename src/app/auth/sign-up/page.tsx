import Link from "next/link";
import { AuthFrame } from "@/components/shell/auth-frame";
import { SignUpForm } from "./sign-up-form";

export const instant = false;

export default function SignUpPage() {
  return (
    <AuthFrame title="Create account" detail="Registration uses the existing Football Hub account service.">
      <SignUpForm />
      <p className="mt-6 text-sm text-muted">
        Already registered?{" "}
        <Link className="text-primary underline-offset-4 hover:underline" href="/auth/sign-in">
          Sign in
        </Link>
      </p>
    </AuthFrame>
  );
}
