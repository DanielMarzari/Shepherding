-- Only the Shepherd team logs in, and only through an account somebody
-- made for them.
--
-- Sign-up is gone: /signup and /confirm, and the pending_signups table
-- the two wrote to. The remaining way in is an account the admin page
-- creates by syncing with the "REFERENCE - Shepherd Team" PCO list. The
-- shared leadership login (users.email = 'leadership', password out of
-- LEADERSHIP_PASSWORD in the environment) stays, so there is a way in
-- while no account exists yet.
--
-- Three changes here, in this order:
--
--   1. Delete every users row that is not the shared leadership login.
--      ON DELETE CASCADE carries that to memberships and sessions, so
--      everybody on a real account is signed out and loses their
--      membership. nav_pins has no key to users ([SCHEMA.md §3]) and is
--      left as-is — the dangling user_ids do nothing, and the next sync
--      will reuse the same ids for the same addresses when it can.
--
--   2. DROP the pending_signups table. No code writes to it any more, and
--      the login action's "you haven't confirmed yet" branch is gone with
--      the same change.
--
--   3. Rename memberships.role value 'member' to 'basic', because member
--      reads as "member of this church" everywhere else in the app. The
--      column has CHECK (role IN ('admin', 'member')); SQLite can't ALTER
--      a CHECK in place, so the table is rebuilt (4 rows on the
--      2026-11-30 production copy) with the new values and the new check.
--      Nothing references memberships, so no FK repointing is needed;
--      memberships_user and memberships_org are recreated afterwards.
--
--   4. Add users.archived_at. A Shepherd who leaves the team keeps their
--      row with archived_at stamped, and comes back by being unarchived
--      on the next sync — so their password and role survive the gap.
--      The session query and the login action both refuse archived rows.
--
-- Transition state after this runs and before the admin clicks Sync with
-- Shepherd team: nobody can sign in except on the leadership password.
-- That is the ONLY way to reach /settings/users on first deploy; the
-- sync button there creates real accounts.
BEGIN IMMEDIATE;

-- 1. Clear real users.
DELETE FROM users WHERE email != 'leadership';

-- 2. Drop the sign-up staging table.
DROP TABLE IF EXISTS pending_signups;

-- 3. Rebuild memberships with the new CHECK and the new value.
CREATE TABLE memberships_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'basic')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, org_id)
);
INSERT INTO memberships_new (id, user_id, org_id, role, created_at)
SELECT id, user_id, org_id,
       CASE role WHEN 'member' THEN 'basic' ELSE role END,
       created_at
  FROM memberships;
DROP TABLE memberships;
ALTER TABLE memberships_new RENAME TO memberships;
CREATE INDEX memberships_user ON memberships(user_id);
CREATE INDEX memberships_org ON memberships(org_id);

-- 4. Soft-delete column so a Shepherd who leaves and comes back keeps
--    their password and role.
ALTER TABLE users ADD COLUMN archived_at TEXT;

INSERT OR IGNORE INTO _migrations (filename) VALUES ('0123_shepherd_team_login.sql');
COMMIT;
