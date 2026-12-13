import { ensureUserProfile } from "@/lib/auth/profiles";
import { getAuthSession } from "@/lib/auth/session";

export async function dreamViewer() {
  const session = await getAuthSession();
  if (!session.authenticated || !session.userId) return null;
  return ensureUserProfile(session.userId, session.email);
}
