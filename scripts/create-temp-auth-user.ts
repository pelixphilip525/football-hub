import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const secret = process.env.SUPABASE_SECRET_KEY!;
  const admin = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const stamp = Date.now().toString(36);
  const email = `fh.browser.${stamp}@gmail.com`;
  const password = `Fh2-${randomBytes(12).toString("base64url")}`;

  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { purpose: "phase2-browser-auth" },
  });

  if (created.error || !created.data.user) {
    console.error(created.error?.message ?? "create failed");
    process.exit(1);
  }

  writeFileSync(
    ".auth-temp-user.json",
    JSON.stringify({ email, password, userId: created.data.user.id }),
    "utf8",
  );
  console.log(JSON.stringify({ ok: true, email, userId: created.data.user.id }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
