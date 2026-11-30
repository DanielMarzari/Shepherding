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
-- The first version of this file DELETEd every row in users whose email
-- was not 'leadership'. That ran clean locally but failed on prod with
-- SQLITE_CONSTRAINT_TRIGGER: organizations.created_by REFERENCES users(id)
-- ON DELETE RESTRICT, and prod's org was created by a real user (not
-- leadership), so the delete was refused. BEGIN IMMEDIATE rolled the
-- whole file back, so prod is still on the pre-0123 schema.
--
-- The fix is to archive rather than delete. archived_at IS NOT NULL
-- means the row cannot sign in (the login action filters on it) and its
-- sessions are dropped, but the row itself stays so every foreign key
-- still has somewhere to point. On top of that, the migration clears
-- their password_hash so an old signup-era password cannot sign them in
-- if the sync ever brings them back. Shepherd team members who come
-- back via sync are RESET to the current SHEPHERD_INITIAL_PASSWORD (see
-- syncShepherdTeamUsers), so returning from archive is equivalent to a
-- fresh account.
--
-- Five changes here, in this order:
--
--   1. ALTER TABLE users ADD COLUMN archived_at TEXT. Needed before the
--      archive step below writes to it.
--
--   2. Archive every users row that is not the shared leadership login:
--      stamp archived_at, clear password_hash. Clearing the hash means
--      no legacy credential survives this migration.
--
--   3. DELETE every session belonging to an archived user. They are
--      signed out at once; a cookie in a browser gets no response from
--      getSession() either (which also filters on archived_at).
--
--   4. DROP the pending_signups table. No code writes to it any more.
--
--   5. Rename memberships.role value 'member' to 'basic'. memberships
--      has CHECK (role IN ('admin', 'member')); SQLite can't ALTER a
--      CHECK in place, so the table is rebuilt (4 rows on the
--      2026-11-30 production copy) with the new values and the new
--      check. Nothing references memberships, so no FK repointing is
--      needed; memberships_user and memberships_org are recreated
--      afterwards.
--
-- Transition state after this runs and before the admin clicks Sync with
-- Shepherd team: nobody can sign in except on the leadership password.
-- That is the only way to reach /settings/users on first deploy; the
-- sync button there creates real accounts.
BEGIN IMMEDIATE;

-- 1. Soft-delete column so a Shepherd who leaves and comes back keeps
--    their foreign-key references intact (organizations.created_by is
--    ON DELETE RESTRICT, so deleting a creator user is never allowed).
ALTER TABLE users ADD COLUMN archived_at TEXT;

-- 2. Archive every real user and wipe the legacy credential.
UPDATE users
   SET archived_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
       password_hash = ''
 WHERE email != 'leadership';

-- 3. Sign them out of every device at once.
DELETE FROM sessions
 WHERE user_id IN (SELECT id FROM users WHERE archived_at IS NOT NULL);

-- 4. Drop the sign-up staging table.
DROP TABLE IF EXISTS pending_signups;

-- 5. Rebuild memberships with the new CHECK and the new role value.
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

INSERT OR IGNORE INTO _migrations (filename) VALUES ('0123_shepherd_team_login.sql');
COMMIT;
