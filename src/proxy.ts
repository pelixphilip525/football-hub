import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/auth/proxy";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    "/admin",
    "/admin/:path*",
    "/profile/:path*",
    "/favorites/:path*",
    "/settings/:path*",
    "/auth/:path*",
  ],
};
