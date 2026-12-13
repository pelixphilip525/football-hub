import { connection } from "next/server";
import { decideAdmin } from "@/lib/admin/access";

export async function GET() {
  await connection();
  const access = await decideAdmin();
  if (access === "admin") return Response.json({ authorized: true });
  return Response.json({ authorized: false }, { status: access === "guest" ? 401 : 403 });
}
