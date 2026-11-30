"use server";

import { redirect } from "next/navigation";
import { verifyPassword } from "@/lib/auth";
import { createSession } from "@/lib/session-write";
import {
  LEADERSHIP_LOGIN,
  checkLeadershipPassword,
  churchOrgId,
  clearLoginFailures,
  ensureLeadershipUser,
  leadershipEnabled,
  loginLocked,
  recordLoginFailure,
} from "@/lib/church-auth";
import { getDb } from "@/lib/db";

const LOCKED = "Too many wrong passwords. Wait 15 minutes and try again.";
const WRONG = "Email or password incorrect.";

/** The email comes back with any error so the form can keep it: React
 *  clears a form after its action runs. Never the password. */
export type LoginState = null | { error: string; email: string };

export async function loginAction(_: LoginState, formData: FormData): Promise<LoginState> {
  const login = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!login || !password) return { error: "Enter your email and password.", email: login };
  if (loginLocked(login)) return { error: LOCKED, email: login };

  // The shared leadership login: its password is only ever in the server's
  // environment, and it is off entirely when that is not set.
  if (login === LEADERSHIP_LOGIN) {
    const orgId = churchOrgId();
    if (!leadershipEnabled() || orgId === null || !checkLeadershipPassword(password)) {
      recordLoginFailure(login);
      return { error: WRONG, email: login };
    }
    clearLoginFailures(login);
    const userId = ensureLeadershipUser(orgId);
    await createSession(userId, orgId);
    redirect("/");
  }

  const db = getDb();
  // archived_at IS NULL: a Shepherd who left the team keeps their row but
  // cannot sign in — restoring them is on the admin page.
  const user = db
    .prepare(
      "SELECT id, password_hash FROM users WHERE email = ? AND archived_at IS NULL",
    )
    .get(login) as { id: number; password_hash: string } | undefined;

  if (!user) {
    recordLoginFailure(login);
    return { error: WRONG, email: login };
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    recordLoginFailure(login);
    return { error: WRONG, email: login };
  }
  clearLoginFailures(login);

  const orgId = churchOrgId();
  const member =
    orgId !== null &&
    db.prepare("SELECT 1 FROM memberships WHERE user_id = ? AND org_id = ?").get(user.id, orgId);
  // Signed in either way: with no membership, /orgs says access was taken
  // away and who to ask, rather than a bare "incorrect password".
  await createSession(user.id, member ? orgId : null);
  redirect(member ? "/" : "/orgs");
}
