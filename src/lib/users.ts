import "server-only";
import { getDb, prepareCached } from "./db";
import { hashPassword, verifyPassword } from "./auth";
import {
  LEADERSHIP_LOGIN,
  CHURCH_EMAIL_DOMAIN,
  isChurchEmail,
  churchOrgId,
} from "./church-auth";
import { PCOClient, type PCOResource } from "./pco-client";
import { getDecryptedCreds } from "./pco";

/** Who may sign in: a row in users with archived_at IS NULL and a
 *  membership in the church's one org. The admin page below creates and
 *  retires those rows by syncing with the "REFERENCE - Shepherd Team"
 *  PCO list — only people on that list, with a @faithchurchpa.com email,
 *  get an account.
 *
 *  Three roles:
 *
 *    shared   users.email = 'leadership'. No row syncs its state and
 *             it is not shown on the admin list; the login lives in
 *             LEADERSHIP_PASSWORD. Here to keep an admin backdoor and
 *             to prevent "no-one can sign in" after a bad sync.
 *    admin    can reach /settings/users and promote others; dmarzari is
 *             bootstrapped as admin the first time sync creates them.
 *    basic    everyone else. Full read access to the app today (role
 *             gating is in /settings/* and sync actions, not on pages),
 *             and no admin-only buttons.
 */

export const SHEPHERD_TEAM_LIST_NAME = "REFERENCE - Shepherd Team";

/** The one address the sync seeds as admin on first create. Any admin
 *  can then promote others from /settings/users. Not a backdoor by
 *  itself — losing access still lands on the leadership login. */
export const BOOTSTRAP_ADMIN_EMAIL = "dmarzari@faithchurchpa.com";

/** What every freshly-synced account starts with.
 *
 *  Lives in the server environment (SHEPHERD_INITIAL_PASSWORD), not in
 *  this repo: the repo is public, and committing the literal lets anyone
 *  try it against any address they guess at belonging to the church
 *  until that person signs in once and changes it. Shared by design —
 *  the admin tells the team in a meeting; each person changes it on
 *  /change-password at first sign-in. The login throttle (church-auth.ts)
 *  caps brute-force attempts at ten per fifteen minutes per address. */
export function initialShepherdPassword(): string | null {
  const p = process.env.SHEPHERD_INITIAL_PASSWORD;
  return p && p.length >= 12 ? p : null;
}

export type UserRole = "admin" | "basic";

export interface UserRow {
  id: number;
  email: string;
  name: string;
  role: UserRole | null;
  createdAt: string;
  archivedAt: string | null;
}

/** For the admin list — leadership is hidden there (its state is not
 *  editable from the app). Archived rows are still returned so the
 *  admin can see who used to be around. */
export function listUsers(orgId: number): UserRow[] {
  return (
    getDb()
      .prepare(
        `SELECT u.id, u.email, u.name, u.created_at AS createdAt,
                u.archived_at AS archivedAt, m.role AS role
           FROM users u
           LEFT JOIN memberships m ON m.user_id = u.id AND m.org_id = ?
          WHERE u.email != ?
          ORDER BY u.archived_at IS NOT NULL, u.email`,
      )
      .all(orgId, LEADERSHIP_LOGIN) as Array<{
      id: number;
      email: string;
      name: string;
      createdAt: string;
      archivedAt: string | null;
      role: UserRole | null;
    }>
  ).map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    createdAt: r.createdAt,
    archivedAt: r.archivedAt,
  }));
}

/** Count of active admins (membership role = admin on an unarchived
 *  user). Used to stop the last admin demoting themselves to basic. */
export function activeAdminCount(orgId: number): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS n
         FROM memberships m
         JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ? AND m.role = 'admin' AND u.archived_at IS NULL`,
    )
    .get(orgId) as { n: number };
  return row.n;
}

// ── Promotion / demotion ─────────────────────────────────────────────

export class UserManagementError extends Error {}

/** Set a user's role in the church org. Refuses to demote the last
 *  active admin (keeps at least one person able to run the sync and
 *  promote others). Leadership is immune to role edits from here. */
export function setUserRole(
  orgId: number,
  targetUserId: number,
  nextRole: UserRole,
): void {
  const db = getDb();
  const target = db
    .prepare("SELECT email, archived_at FROM users WHERE id = ?")
    .get(targetUserId) as
    | { email: string; archived_at: string | null }
    | undefined;
  if (!target) throw new UserManagementError("That user doesn't exist.");
  if (target.email === LEADERSHIP_LOGIN) {
    throw new UserManagementError("The shared leadership login is set in the server environment, not here.");
  }
  if (target.archived_at) {
    throw new UserManagementError("Restore the account first (run Sync with Shepherd team).");
  }
  const current = db
    .prepare("SELECT role FROM memberships WHERE user_id = ? AND org_id = ?")
    .get(targetUserId, orgId) as { role: UserRole } | undefined;
  if (current?.role === nextRole) return;
  if (current?.role === "admin" && nextRole === "basic") {
    if (activeAdminCount(orgId) <= 1) {
      throw new UserManagementError("Promote another admin first — someone has to be able to run the sync.");
    }
  }
  if (current) {
    db.prepare("UPDATE memberships SET role = ? WHERE user_id = ? AND org_id = ?").run(
      nextRole,
      targetUserId,
      orgId,
    );
  } else {
    db.prepare(
      "INSERT INTO memberships (user_id, org_id, role) VALUES (?, ?, ?)",
    ).run(targetUserId, orgId, nextRole);
  }
}

// ── Change password (self-service) ───────────────────────────────────

/** A signed-in user changing their own password. The current password
 *  must verify; new password is at least 8 characters. Throws
 *  UserManagementError with a message suitable for the form. */
export async function changeOwnPassword(
  userId: number,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  if (newPassword.length < 8) {
    throw new UserManagementError("Your new password needs at least 8 characters.");
  }
  if (newPassword === currentPassword) {
    throw new UserManagementError("The new password matches the old one.");
  }
  const db = getDb();
  const row = db
    .prepare("SELECT password_hash FROM users WHERE id = ? AND archived_at IS NULL")
    .get(userId) as { password_hash: string } | undefined;
  if (!row) throw new UserManagementError("Your account is no longer active.");
  const ok = await verifyPassword(currentPassword, row.password_hash);
  if (!ok) throw new UserManagementError("Your current password is wrong.");
  const hash = await hashPassword(newPassword);
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, userId);
  // Sign them out of every other device so a shared machine doesn't keep
  // a session on the old password. Their current cookie stays valid
  // because we look up by session id, not by hash.
  db.prepare(
    `DELETE FROM sessions
      WHERE user_id = ?
        AND id != COALESCE(
          (SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1),
          '')`,
  ).run(userId, userId);
}

// ── Sync with Shepherd team ──────────────────────────────────────────

export interface SyncResult {
  /** Accounts created on this run. */
  created: Array<{ email: string; name: string; role: UserRole }>;
  /** Accounts that were archived and are now active again. */
  restored: Array<{ email: string; name: string }>;
  /** Accounts the sync left alone (already active). */
  unchanged: Array<{ email: string; name: string }>;
  /** Accounts archived because they are no longer on the list. */
  archived: Array<{ email: string; name: string }>;
  /** People on the list who have no @faithchurchpa.com email — the
   *  sync has nothing to create for them. */
  skipped: Array<{ name: string; reason: string }>;
}

interface ShepherdPersonFromPco {
  personId: string;
  firstName: string | null;
  lastName: string | null;
  churchEmails: string[];
}

/** Pull every member of REFERENCE - Shepherd Team from PCO, with their
 *  emails. Filters to addresses on the church domain. */
async function fetchShepherdTeamFromPco(
  client: PCOClient,
  listPcoId: string,
): Promise<ShepherdPersonFromPco[]> {
  const people: Array<{
    id: string;
    firstName: string | null;
    lastName: string | null;
    emailIds: string[];
  }> = [];
  const emailById = new Map<string, string>();

  for await (const { page } of client.paginate<PCOResource>(
    `/people/v2/lists/${listPcoId}/people?include=emails&per_page=100`,
  )) {
    for (const inc of page.included ?? []) {
      if (inc.type !== "Email") continue;
      const addr = (inc.attributes as Record<string, unknown> | undefined)?.address;
      if (typeof addr === "string" && addr.includes("@")) {
        emailById.set(inc.id, addr.trim());
      }
    }
    const arr = Array.isArray(page.data) ? page.data : [page.data];
    for (const p of arr) {
      const attrs = (p.attributes ?? {}) as Record<string, unknown>;
      const rels = p.relationships ?? {};
      const emailRel = rels.emails?.data;
      const emailIds: string[] = Array.isArray(emailRel)
        ? emailRel.map((r) => r.id)
        : emailRel
          ? [emailRel.id]
          : [];
      people.push({
        id: p.id,
        firstName: (attrs.first_name as string | undefined) ?? null,
        lastName: (attrs.last_name as string | undefined) ?? null,
        emailIds,
      });
    }
  }

  return people.map((p) => {
    const churchEmails: string[] = [];
    for (const id of p.emailIds) {
      const addr = emailById.get(id);
      if (addr && isChurchEmail(addr.toLowerCase())) {
        churchEmails.push(addr.toLowerCase());
      }
    }
    return {
      personId: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      churchEmails: [...new Set(churchEmails)],
    };
  });
}

/** The admin button. Fetches the Shepherd team list from PCO, upserts a
 *  user for every @faithchurchpa.com email on it, archives everyone
 *  else (except leadership), and returns a report the admin page shows.
 *
 *  Idempotent: calling twice in a row does nothing to the DB on the
 *  second call. */
export async function syncShepherdTeamUsers(orgId: number): Promise<SyncResult> {
  const creds = getDecryptedCreds(orgId);
  if (!creds) {
    throw new UserManagementError("PCO is not connected. Add credentials on /pco first.");
  }
  // Find the list's pco_id. The lists sync populates pco_lists; if the
  // row is missing, the admin needs to run a PCO sync first.
  const listRow = getDb()
    .prepare(
      "SELECT pco_id FROM pco_lists WHERE org_id = ? AND name = ? LIMIT 1",
    )
    .get(orgId, SHEPHERD_TEAM_LIST_NAME) as { pco_id: string } | undefined;
  if (!listRow) {
    throw new UserManagementError(
      `No list named "${SHEPHERD_TEAM_LIST_NAME}" has been synced yet. Run a PCO sync, then try again.`,
    );
  }

  const initial = initialShepherdPassword();
  if (!initial) {
    throw new UserManagementError(
      "Set SHEPHERD_INITIAL_PASSWORD in the server environment first (at least 12 characters). New accounts are seeded with that password.",
    );
  }

  const client = new PCOClient({ appId: creds.appId, secret: creds.secret });
  const members = await fetchShepherdTeamFromPco(client, listRow.pco_id);

  const defaultHash = await hashPassword(initial);
  const nowIso = new Date().toISOString();
  const db = getDb();

  const result: SyncResult = {
    created: [],
    restored: [],
    unchanged: [],
    archived: [],
    skipped: [],
  };

  // Build the set of addresses that SHOULD have an active account after
  // this run. One list-member can carry multiple addresses; each counts.
  const wantedEmails = new Set<string>();
  const wantedByEmail = new Map<string, ShepherdPersonFromPco>();
  for (const m of members) {
    const displayName =
      [m.firstName, m.lastName].filter(Boolean).join(" ") || `PCO #${m.personId}`;
    if (m.churchEmails.length === 0) {
      result.skipped.push({
        name: displayName,
        reason: `No @${CHURCH_EMAIL_DOMAIN} email on PCO.`,
      });
      continue;
    }
    for (const email of m.churchEmails) {
      wantedEmails.add(email);
      // First-wins for name on the (unlikely) collision of two people
      // sharing one address.
      if (!wantedByEmail.has(email)) wantedByEmail.set(email, m);
    }
  }

  const upsert = db.transaction(() => {
    for (const email of wantedEmails) {
      const member = wantedByEmail.get(email)!;
      const displayName =
        [member.firstName, member.lastName].filter(Boolean).join(" ") ||
        `PCO #${member.personId}`;
      const existing = prepareCached(
        "SELECT id, archived_at FROM users WHERE email = ?",
      ).get(email) as { id: number; archived_at: string | null } | undefined;

      if (!existing) {
        const role: UserRole = email === BOOTSTRAP_ADMIN_EMAIL ? "admin" : "basic";
        const insertedId = prepareCached(
          `INSERT INTO users (email, password_hash, name, email_verified_at)
           VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
        ).run(email, defaultHash, displayName).lastInsertRowid as number;
        prepareCached(
          "INSERT INTO memberships (user_id, org_id, role) VALUES (?, ?, ?)",
        ).run(insertedId, orgId, role);
        result.created.push({ email, name: displayName, role });
        continue;
      }
      if (existing.archived_at) {
        // Coming back — clear the archive, update the display name
        // (PCO names drift), and reset the password to the current
        // shared initial. A returning account is equivalent to a
        // fresh one: whatever they chose while they were on the team
        // does not come back with them, and migration 0123's archived
        // rows (which carry no bcrypt hash at all) get a usable one
        // here. The role they had before is preserved.
        prepareCached(
          `UPDATE users
              SET archived_at = NULL, name = ?, password_hash = ?
            WHERE id = ?`,
        ).run(displayName, defaultHash, existing.id);
        // Make sure a membership exists (may have been orphaned if the
        // org row was ever rebuilt).
        prepareCached(
          `INSERT OR IGNORE INTO memberships (user_id, org_id, role)
           VALUES (?, ?, 'basic')`,
        ).run(existing.id, orgId);
        result.restored.push({ email, name: displayName });
      } else {
        // Already active. Only touch the display name, in case PCO's
        // version is newer.
        prepareCached("UPDATE users SET name = ? WHERE id = ?").run(
          displayName,
          existing.id,
        );
        result.unchanged.push({ email, name: displayName });
      }
    }

    // Archive anyone currently active who isn't on the list, except
    // leadership (which is env-based and should never be touched here).
    const activeRows = prepareCached(
      `SELECT id, email, name FROM users
        WHERE archived_at IS NULL AND email != ?`,
    ).all(LEADERSHIP_LOGIN) as Array<{ id: number; email: string; name: string }>;
    for (const row of activeRows) {
      if (wantedEmails.has(row.email)) continue;
      prepareCached("UPDATE users SET archived_at = ? WHERE id = ?").run(
        nowIso,
        row.id,
      );
      // Drop their sessions so an archived user is signed out at once.
      prepareCached("DELETE FROM sessions WHERE user_id = ?").run(row.id);
      result.archived.push({ email: row.email, name: row.name });
    }
  });
  upsert();

  return result;
}

/** Convenience for the admin page: orgId from the one-church helper. */
export function requireChurchOrgId(): number {
  const id = churchOrgId();
  if (id === null) {
    throw new UserManagementError("The church org isn't set up yet.");
  }
  return id;
}

// ── First-boot auto-sync ─────────────────────────────────────────────

let initialSyncAttempted = false;

/** Run the Shepherd-team sync automatically when a fresh deploy has no
 *  real accounts in place. Called from src/instrumentation.ts, which
 *  Next.js invokes once per server start.
 *
 *  Idempotent: the "no real accounts yet" guard means a routine pm2
 *  restart on an already-seeded org returns without touching the DB,
 *  and the module-level flag means two concurrent boots can't double-fire
 *  it within one process either. Silently no-ops when any precondition
 *  is missing — the admin can always trigger the sync by hand from
 *  /settings/users once the gap is filled. */
export async function maybeInitialShepherdSync(): Promise<void> {
  if (initialSyncAttempted) return;
  initialSyncAttempted = true;

  const orgId = churchOrgId();
  if (orgId === null) return;

  // Real accounts already in place? Nothing to seed.
  const existing = getDb()
    .prepare(
      `SELECT 1 FROM users
        WHERE email != ? AND archived_at IS NULL
        LIMIT 1`,
    )
    .get(LEADERSHIP_LOGIN);
  if (existing) return;

  // Preconditions: everything syncShepherdTeamUsers itself needs. We
  // check them here so a missing one logs a readable line rather than
  // throwing UserManagementError into the instrumentation handler.
  if (!getDecryptedCreds(orgId)) {
    console.log(
      "[auto-sync] skipped — PCO credentials not configured. " +
        "Add them on /pco, then click Sync on /settings/users.",
    );
    return;
  }
  const listRow = getDb()
    .prepare("SELECT 1 FROM pco_lists WHERE org_id = ? AND name = ? LIMIT 1")
    .get(orgId, SHEPHERD_TEAM_LIST_NAME);
  if (!listRow) {
    console.log(
      `[auto-sync] skipped — the "${SHEPHERD_TEAM_LIST_NAME}" list ` +
        "hasn't been synced from PCO yet. Run a PCO sync, then click " +
        "Sync on /settings/users.",
    );
    return;
  }
  if (!initialShepherdPassword()) {
    console.log(
      "[auto-sync] skipped — SHEPHERD_INITIAL_PASSWORD is not set in the " +
        "server environment (needs >= 12 characters).",
    );
    return;
  }

  const result = await syncShepherdTeamUsers(orgId);
  console.log(
    `[auto-sync] created ${result.created.length}, restored ${result.restored.length}, ` +
      `archived ${result.archived.length}, skipped ${result.skipped.length}.`,
  );
}
