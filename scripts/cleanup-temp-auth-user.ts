import { readFileSync, unlinkSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
async function main() {
  if (!existsSync(".auth-temp-user.json")) {
    console.log(JSON.stringify({ cleaned: true, note: "already gone" }));
    return;
  }
  const { userId } = JSON.parse(readFileSync(".auth-temp-user.json", "utf8"));
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const del = await admin.auth.admin.deleteUser(userId);
  unlinkSync(".auth-temp-user.json");
  console.log(JSON.stringify({ cleaned: !del.error, error: del.error?.message ?? null }));
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
