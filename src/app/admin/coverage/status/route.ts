import { connection } from "next/server";
import { NextResponse } from "next/server";
import { decideAdmin } from "@/lib/admin/access";
import { loadCoverage } from "@/lib/admin/coverage-read";

export async function GET() {
  await connection();
  const access = await decideAdmin();
  if (access === "guest") return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (access !== "admin") return NextResponse.json({ error: "Not an administrator." }, { status: 403 });
  const data = await loadCoverage({});
  return NextResponse.json({
    rows: data.rows.map((row) => ({ id: row.id, state: row.state, stored: row.stored, percent: row.percent })),
  });
}
