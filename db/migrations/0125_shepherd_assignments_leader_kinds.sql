-- Add two new target kinds to shepherd_assignments so a shepherd can
-- oversee *just the leaders* of a group or of every group of a type —
-- without taking on every member of those rosters. Picking one of
-- these kinds filters pco_group_memberships to role = 'leader' when
-- resolving who the assignment reaches.
--
-- SQLite can't ALTER a CHECK constraint in place. The pattern is the
-- usual rebuild: new table with the new constraint, INSERT…SELECT the
-- old rows, drop the old table, rename, recreate indexes. Existing
-- rows are untouched — their target_kind values are all in the old
-- set, so they pass the new constraint unchanged.

PRAGMA foreign_keys = OFF;

BEGIN IMMEDIATE;

CREATE TABLE shepherd_assignments__new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  shepherd_person_id TEXT NOT NULL,
  target_kind TEXT NOT NULL
    CHECK (target_kind IN (
      'group', 'group_type', 'team', 'service_type',
      'team_position', 'person', 'membership_type',
      'shepherd_team', 'reference_list',
      'group_leaders', 'group_type_leaders'
    )),
  target_id TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
    DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (org_id, shepherd_person_id, target_kind, target_id),
  FOREIGN KEY (org_id, shepherd_person_id)
    REFERENCES pco_people(org_id, pco_id) ON DELETE RESTRICT
);

INSERT INTO shepherd_assignments__new
  (id, org_id, shepherd_person_id, target_kind, target_id, note, created_at)
SELECT id, org_id, shepherd_person_id, target_kind, target_id, note, created_at
  FROM shepherd_assignments;

DROP TABLE shepherd_assignments;
ALTER TABLE shepherd_assignments__new RENAME TO shepherd_assignments;

CREATE INDEX shepherd_assignments_org_shep
  ON shepherd_assignments(org_id, shepherd_person_id);
CREATE INDEX shepherd_assignments_org_target
  ON shepherd_assignments(org_id, target_kind, target_id);

COMMIT;

PRAGMA foreign_keys = ON;
