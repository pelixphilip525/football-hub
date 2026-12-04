import Link from "next/link";
import { AuthFrame } from "@/components/shell/auth-frame";
import { RecoverForm } from "./recover-form";

export const instant = false;

export default function RecoverPage() {
  return (
    <AuthFrame title="Password recovery" detail="Sends a recovery email when account email delivery is configured.">
      <RecoverForm />
      <p className="mt-6 text-sm text-muted">
        <Link className="text-primary underline-offset-4 hover:underline" href="/auth/sign-in">
          Back to sign in
        </Link>
      </p>
    </AuthFrame>
  );
}
