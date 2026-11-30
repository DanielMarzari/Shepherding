import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getDb } from "./db";

/** Cookie-mutation helpers, kept in their OWN module so the bundle
 *  every server component touches (src/lib/auth.ts) contains zero
 *  cookies().set / cookies().delete calls.
 *
 *  Why split: on prod, Next.js 16 was throwing "Cookies can only be
 *  modified in a Server Action or Route Handler" with a stack that
 *  rooted in the auth chunk. getSession itself was clean (no mutation
 *  calls after cd1fa38), but the auth chunk also held createSession
 *  (set) and destroySession (delete) as exports. Server actions import
 *  them fine, but having them in the same chunk as the reader functions
 *  was the only material change we could find. Lifting the mutators
 *  out removes any shared surface between render paths and cookie
 *  writes. Both functions are called ONLY from files that open with
 *  "use server". */

const SESSION_COOKIE = "shepherding_session";
const SESSION_DAYS = 30;

function newSessionId(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function expiresAt(): string {
  return new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export async function createSession(userId: number, orgId: number | null) {
  const id = newSessionId();
  const db = getDb();
  db.prepare(
    "INSERT INTO sessions (id, user_id, current_org_id, expires_at) VALUES (?, ?, ?, ?)",
  ).run(id, userId, orgId, expiresAt());
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function destroySession() {
  const cookieStore = await cookies();
  const id = cookieStore.get(SESSION_COOKIE)?.value;
  if (id) {
    getDb().prepare("DELETE FROM sessions WHERE id = ?").run(id);
  }
  cookieStore.delete(SESSION_COOKIE);
}
