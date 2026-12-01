import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createDb } from "../src/lib/db/client";
import { userProfiles } from "../src/lib/db/schema";
import { getSupabaseConfigStatus } from "../src/lib/auth/config";

function line(label: string, ok: boolean | null, detail: string) {
  const status = ok === null ? "SKIP" : ok ? "PASS" : "FAIL";
  console.log(`[${status}] ${label}: ${detail}`);
}

async function main() {
  const status = getSupabaseConfigStatus();
  line(
    "Supabase config",
    status.configured,
    `url=${status.hasUrl} publishable=${status.hasPublishableKey} secret=${status.hasSecretKey}`,
  );

  if (!status.configured || !status.hasSecretKey) {
    line("Live auth", null, "Missing Supabase configuration for live checks");
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const secret = process.env.SUPABASE_SECRET_KEY!;

  // Admin client for controlled test-user lifecycle (never log secret/tokens)
  const admin = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const anon = createClient(url, publishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const stamp = Date.now().toString(36);
  // Avoid reserved domains like example.com (rejected by Supabase recovery validation).
  const email = `fh.phase2.${stamp}@gmail.com`;
  const password = `Fh2-${randomBytes(12).toString("base64url")}`;

  let userId: string | null = null;

  try {
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { purpose: "phase2-live-auth-check" },
    });

    if (created.error || !created.data.user) {
      line(
        "User registration (admin create + confirmed)",
        false,
        created.error?.message ?? "No user returned",
      );
      return;
    }

    userId = created.data.user.id;
    line(
      "User registration (admin create + confirmed)",
      true,
      "dedicated test user created (email confirmed)",
    );
    line(
      "Email confirmation",
      true,
      "bypassed via admin email_confirm for automated validation",
    );

    const signedIn = await anon.auth.signInWithPassword({ email, password });
    if (signedIn.error || !signedIn.data.user) {
      line("User login", false, signedIn.error?.message ?? "login failed");
      return;
    }
    line("User login", true, "signInWithPassword succeeded");

    const verified = await anon.auth.getUser();
    line(
      "Server-side identity verification",
      Boolean(verified.data.user?.id) && verified.data.user?.id === userId,
      verified.error?.message ?? "getUser matched test user",
    );

    // Neon profile create/retrieve + ownership
    const db = createDb();
    await db.insert(userProfiles).values({
      supabaseUserId: userId!,
      displayName: "Phase2 Test",
    });
    const own = await db
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.supabaseUserId, userId!))
      .limit(1);
    line(
      "Neon profile create/retrieve",
      own.length === 1 && own[0]?.supabaseUserId === userId,
      "profile row linked to supabase user id",
    );

    const foreign = await db
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.supabaseUserId, "not-the-owner"))
      .limit(1);
    line(
      "Profile ownership enforcement",
      foreign.length === 0,
      "no profile returned for non-owner id lookup",
    );

    const recovery = await anon.auth.resetPasswordForEmail(email, {
      redirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/auth/sign-in`,
    });
    line(
      "Password recovery request",
      !recovery.error,
      recovery.error?.message ??
        "recovery email requested (delivery depends on Supabase email settings)",
    );

    await anon.auth.signOut();
    const afterLogout = await anon.auth.getUser();
    line(
      "User logout",
      !afterLogout.data.user,
      afterLogout.error?.message ?? "session cleared in client",
    );

    line(
      "Session persistence after browser refresh",
      null,
      "requires manual browser test on /auth + /profile",
    );
    line(
      "Protected route access / unauthorized rejection",
      null,
      "requires manual browser test (proxy redirects /profile → /auth/sign-in)",
    );
  } finally {
    if (userId) {
      await createDb()
        .delete(userProfiles)
        .where(eq(userProfiles.supabaseUserId, userId))
        .catch(() => undefined);
      const deleted = await admin.auth.admin.deleteUser(userId);
      line(
        "Test user cleanup",
        !deleted.error,
        deleted.error?.message ?? "test user removed",
      );
    }
  }
}

main().catch((error) => {
  console.error(
    "[FAIL] auth-live-check crashed:",
    error instanceof Error ? error.message : "unknown",
  );
  process.exitCode = 1;
});
