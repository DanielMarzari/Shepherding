-- Staff feedback on the printed membership audit.
--
-- Prints the audit, hands the pages round, collects three columns back:
-- Here (we know this person is still around), Gone (they aren't any
-- more), and a handwritten note (why, usually). The /membership-cleanup
-- page uploads the sheet as a CSV and reconciles it against the current
-- membership roster.
--
-- Rows come in two shapes:
--
--   person_id NOT NULL          A name on the sheet that matched a
--                               pco_people row. The authoritative name
--                               lives there; we only store what staff
--                               said about them.
--
--   unmatched_name NOT NULL     A name on the sheet we could not match
--                               (OCR glitch, two names in one cell,
--                               punctuation drift). Kept so the admin
--                               can see what was dropped and fix PCO or
--                               the sheet before next time.
--
-- Uploading a new CSV replaces the org's rows outright — the sheet is a
-- snapshot, not a log, and merging would leave half of last round's
-- feedback alive after staff told us to drop a person they'd re-flagged.
BEGIN IMMEDIATE;

CREATE TABLE IF NOT EXISTS membership_audit_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  person_id TEXT,
  unmatched_name TEXT,
  is_here INTEGER NOT NULL DEFAULT 0,
  is_gone INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (
    (person_id IS NOT NULL AND unmatched_name IS NULL)
    OR (person_id IS NULL AND unmatched_name IS NOT NULL)
  ),
  FOREIGN KEY (org_id, person_id) REFERENCES pco_people(org_id, pco_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS membership_audit_feedback_person
  ON membership_audit_feedback(org_id, person_id)
  WHERE person_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS membership_audit_feedback_unmatched
  ON membership_audit_feedback(org_id, unmatched_name)
  WHERE unmatched_name IS NOT NULL;

INSERT OR IGNORE INTO _migrations (filename) VALUES ('0124_membership_audit_feedback.sql');
COMMIT;
