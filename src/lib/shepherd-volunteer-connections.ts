import "server-only";
import { getDb } from "./db";
import { decryptJson } from "./encryption";
import { listAssignments } from "./assignments-read";
import type { TargetKind } from "./assignments-types";
import { getListByName } from "./lists-read";
import { DEFAULT_BANDWIDTH, SHEPHERD_TEAM_LIST } from "./shepherd-assign";
import { VOLUNTEER_SHEPHERD_TAG_ID } from "./volunteer-shepherds-read";

/** The /shepherd-team/volunteer-connections read.
 *
 *  Reads each staff shepherd's assignments (what they oversee — a team,
 *  a service type, a group type, etc.) and lists the people reached by
 *  each assignment who are ALSO tagged Volunteer Shepherd. The result
 *  is "who does Brian actually shepherd", restricted to the lay
 *  shepherds Dan is trying to connect to staff.
 *
 *  The query shape is one small query per target_kind, joining from
 *  shepherd_assignments through the appropriate PCO table back to
 *  pco_person_tags filtered to the Volunteer Shepherd tag. That way
 *  we never fan out across all members of a team only to discard most
 *  of them. */

interface PIIBlob {
  first_name?: string | null;
  last_name?: string | null;
}

export interface ConnectionPerson {
  personId: string;
  name: string;
  membershipType: string | null;
  status: string | null;
  lastActivityAt: string | null;
}

export interface VolunteerConnection {
  assignmentId: number;
  targetKind: TargetKind;
  targetId: string;
  targetName: string;
  note: string | null;
  people: ConnectionPerson[];
}

export interface ShepherdWithVolunteerConnections {
  personId: string;
  name: string;
  initials: string;
  bandwidth: number;
  bandwidthSet: boolean;
  /** Distinct volunteer shepherds reached across all of this
   *  shepherd's connections. Not the sum of the chips — someone in
   *  both the Worship Team and the Classic Service counts once. */
  volunteerCount: number;
  connections: VolunteerConnection[];
}

const nameOf = (f: string | null, l: string | null, id: string) =>
  [f?.trim(), l?.trim()].filter(Boolean).join(" ") || `(unknown #${id})`;

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase() || "??";

/** A row the per-kind queries all return the same shape of. */
interface Hit {
  assignmentId: number;
  shepherdPersonId: string;
  targetId: string;
  personId: string;
}

export function listShepherdVolunteerConnections(
  orgId: number,
): ShepherdWithVolunteerConnections[] {
  const db = getDb();

  // The shepherd team roster — one row per shepherd, from the reference list.
  const teamList = getListByName(orgId, SHEPHERD_TEAM_LIST);
  const shepherdIds = new Set((teamList?.members ?? []).map((m) => m.personId));
  if (shepherdIds.size === 0) return [];

  // Everyone on this shepherd's assignments table, keyed by id so we can
  // rehydrate the row after resolving person reach.
  const assignments = listAssignments(orgId);
  const byKind = new Map<TargetKind, typeof assignments>();
  for (const a of assignments) {
    if (!shepherdIds.has(a.shepherdPersonId)) continue;
    const arr = byKind.get(a.targetKind) ?? [];
    arr.push(a);
    byKind.set(a.targetKind, arr);
  }

  // Resolve reach, one kind at a time, filtered to the Volunteer Shepherd
  // tag inside the query so we never materialize "every member of this team".
  const hitsByAssignment = new Map<number, Hit[]>();
  const record = (rows: Hit[]) => {
    for (const r of rows) {
      const arr = hitsByAssignment.get(r.assignmentId) ?? [];
      arr.push(r);
      hitsByAssignment.set(r.assignmentId, arr);
    }
  };
  const idsOf = (kind: TargetKind) =>
    [...new Set((byKind.get(kind) ?? []).map((a) => a.targetId))];
  const assignIdByTarget = (kind: TargetKind) => {
    // Several shepherds can oversee the same target — map target → every
    // assignment row that mentions it, so we attribute hits to all of them.
    const m = new Map<string, Array<{ id: number; shep: string }>>();
    for (const a of byKind.get(kind) ?? []) {
      const arr = m.get(a.targetId) ?? [];
      arr.push({ id: a.id, shep: a.shepherdPersonId });
      m.set(a.targetId, arr);
    }
    return m;
  };
  const fan = (
    kind: TargetKind,
    rows: Array<{ target_id: string; person_id: string }>,
  ) => {
    const idx = assignIdByTarget(kind);
    const hits: Hit[] = [];
    for (const r of rows) {
      const owners = idx.get(r.target_id) ?? [];
      for (const o of owners) {
        hits.push({
          assignmentId: o.id,
          shepherdPersonId: o.shep,
          targetId: r.target_id,
          personId: r.person_id,
        });
      }
    }
    record(hits);
  };

  const VS = VOLUNTEER_SHEPHERD_TAG_ID;
  const ph = (list: string[]) => list.map(() => "?").join(",");

  // group: pco_group_memberships
  const groupIds = idsOf("group");
  if (groupIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT m.group_id AS target_id, m.person_id AS person_id
           FROM pco_group_memberships m
           JOIN pco_person_tags pt
             ON pt.org_id = m.org_id AND pt.person_id = m.person_id AND pt.tag_id = ?
          WHERE m.org_id = ? AND m.archived_at IS NULL
            AND m.group_id IN (${ph(groupIds)})`,
      )
      .all(VS, orgId, ...groupIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("group", rows);
  }

  // group_leaders: pco_group_memberships filtered to role = 'leader'
  const groupLeaderIds = idsOf("group_leaders");
  if (groupLeaderIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT m.group_id AS target_id, m.person_id AS person_id
           FROM pco_group_memberships m
           JOIN pco_person_tags pt
             ON pt.org_id = m.org_id AND pt.person_id = m.person_id AND pt.tag_id = ?
          WHERE m.org_id = ? AND m.archived_at IS NULL
            AND lower(m.role) = 'leader'
            AND m.group_id IN (${ph(groupLeaderIds)})`,
      )
      .all(VS, orgId, ...groupLeaderIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("group_leaders", rows);
  }

  // group_type_leaders: same join, filtered to leaders.
  const groupTypeLeaderIds = idsOf("group_type_leaders");
  if (groupTypeLeaderIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT g.group_type_id AS target_id, m.person_id AS person_id
           FROM pco_groups g
           JOIN pco_group_memberships m
             ON m.org_id = g.org_id AND m.group_id = g.pco_id
            AND m.archived_at IS NULL
            AND lower(m.role) = 'leader'
           JOIN pco_person_tags pt
             ON pt.org_id = m.org_id AND pt.person_id = m.person_id AND pt.tag_id = ?
          WHERE g.org_id = ? AND g.archived_at IS NULL
            AND g.group_type_id IN (${ph(groupTypeLeaderIds)})`,
      )
      .all(VS, orgId, ...groupTypeLeaderIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("group_type_leaders", rows);
  }

  // group_type: pco_groups -> pco_group_memberships
  const groupTypeIds = idsOf("group_type");
  if (groupTypeIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT g.group_type_id AS target_id, m.person_id AS person_id
           FROM pco_groups g
           JOIN pco_group_memberships m
             ON m.org_id = g.org_id AND m.group_id = g.pco_id
            AND m.archived_at IS NULL
           JOIN pco_person_tags pt
             ON pt.org_id = m.org_id AND pt.person_id = m.person_id AND pt.tag_id = ?
          WHERE g.org_id = ? AND g.archived_at IS NULL
            AND g.group_type_id IN (${ph(groupTypeIds)})`,
      )
      .all(VS, orgId, ...groupTypeIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("group_type", rows);
  }

  // team: pco_team_memberships
  const teamIds = idsOf("team");
  if (teamIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT m.team_id AS target_id, m.person_id AS person_id
           FROM pco_team_memberships m
           JOIN pco_teams t
             ON t.org_id = m.org_id AND t.pco_id = m.team_id
           JOIN pco_person_tags pt
             ON pt.org_id = m.org_id AND pt.person_id = m.person_id AND pt.tag_id = ?
          WHERE m.org_id = ? AND m.archived_at IS NULL
            AND t.archived_at IS NULL AND t.deleted_at IS NULL
            AND m.team_id IN (${ph(teamIds)})`,
      )
      .all(VS, orgId, ...teamIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("team", rows);
  }

  // service_type: pco_teams -> pco_team_memberships
  const serviceTypeIds = idsOf("service_type");
  if (serviceTypeIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT t.service_type_id AS target_id, m.person_id AS person_id
           FROM pco_teams t
           JOIN pco_team_memberships m
             ON m.org_id = t.org_id AND m.team_id = t.pco_id
            AND m.archived_at IS NULL
           JOIN pco_person_tags pt
             ON pt.org_id = m.org_id AND pt.person_id = m.person_id AND pt.tag_id = ?
          WHERE t.org_id = ? AND t.archived_at IS NULL AND t.deleted_at IS NULL
            AND t.service_type_id IN (${ph(serviceTypeIds)})`,
      )
      .all(VS, orgId, ...serviceTypeIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("service_type", rows);
  }

  // team_position
  const positionIds = idsOf("team_position");
  if (positionIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT m.position_id AS target_id, m.person_id AS person_id
           FROM pco_team_memberships m
           JOIN pco_person_tags pt
             ON pt.org_id = m.org_id AND pt.person_id = m.person_id AND pt.tag_id = ?
          WHERE m.org_id = ? AND m.archived_at IS NULL
            AND m.position_id IN (${ph(positionIds)})`,
      )
      .all(VS, orgId, ...positionIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("team_position", rows);
  }

  // membership_type
  const memTypes = idsOf("membership_type");
  if (memTypes.length > 0) {
    const rows = db
      .prepare(
        `SELECT p.membership_type AS target_id, p.pco_id AS person_id
           FROM pco_people p
           JOIN pco_person_tags pt
             ON pt.org_id = p.org_id AND pt.person_id = p.pco_id AND pt.tag_id = ?
          WHERE p.org_id = ? AND p.membership_type IN (${ph(memTypes)})`,
      )
      .all(VS, orgId, ...memTypes) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("membership_type", rows);
  }

  // reference_list
  const listIds = idsOf("reference_list");
  if (listIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT lm.list_id AS target_id, lm.person_id AS person_id
           FROM pco_list_memberships lm
           JOIN pco_person_tags pt
             ON pt.org_id = lm.org_id AND pt.person_id = lm.person_id AND pt.tag_id = ?
          WHERE lm.org_id = ? AND lm.list_id IN (${ph(listIds)})`,
      )
      .all(VS, orgId, ...listIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("reference_list", rows);
  }

  // person: one-to-one. Include the target only if THAT person is a
  // volunteer shepherd.
  const personIds = idsOf("person");
  if (personIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT pt.person_id AS target_id, pt.person_id AS person_id
           FROM pco_person_tags pt
          WHERE pt.org_id = ? AND pt.tag_id = ?
            AND pt.person_id IN (${ph(personIds)})`,
      )
      .all(orgId, VS, ...personIds) as Array<{
      target_id: string;
      person_id: string;
    }>;
    fan("person", rows);
  }

  // shepherd_team: everyone else on the shepherd team, minus the shepherd
  // themselves. This isn't about volunteer shepherds, so skip here — leave
  // the assignment visible with an empty people list.

  // Decrypt every person who shows up once, globally.
  const allPersonIds = new Set<string>();
  for (const hits of hitsByAssignment.values()) {
    for (const h of hits) allPersonIds.add(h.personId);
  }
  for (const id of shepherdIds) allPersonIds.add(id);
  const nameById = new Map<string, string>();
  interface PersonMeta {
    membershipType: string | null;
    status: string | null;
    lastActivityAt: string | null;
  }
  const metaById = new Map<string, PersonMeta>();
  if (allPersonIds.size > 0) {
    const ids = [...allPersonIds];
    const rows = db
      .prepare(
        `SELECT pco_id, enc_pii, first_name, last_name,
                membership_type, status, last_activity_at
           FROM pco_people
          WHERE org_id = ? AND pco_id IN (${ph(ids)})`,
      )
      .all(orgId, ...ids) as Array<{
      pco_id: string;
      enc_pii: string | null;
      first_name: string | null;
      last_name: string | null;
      membership_type: string | null;
      status: string | null;
      last_activity_at: string | null;
    }>;
    for (const r of rows) {
      let f = r.first_name;
      let l = r.last_name;
      if (!f || !l) {
        const pii = decryptJson<PIIBlob>(r.enc_pii) ?? {};
        f = f ?? pii.first_name ?? null;
        l = l ?? pii.last_name ?? null;
      }
      nameById.set(r.pco_id, nameOf(f, l, r.pco_id));
      metaById.set(r.pco_id, {
        membershipType: r.membership_type,
        status: r.status,
        lastActivityAt: r.last_activity_at,
      });
    }
  }

  // Build connection rows and group by shepherd.
  const bandRows = db
    .prepare(
      `SELECT shepherd_person_id AS id, max_people AS n
         FROM shepherd_bandwidth WHERE org_id = ?`,
    )
    .all(orgId) as Array<{ id: string; n: number }>;
  const bandById = new Map(bandRows.map((b) => [b.id, b.n]));
  const shepherdMap = new Map<string, ShepherdWithVolunteerConnections>();
  for (const id of shepherdIds) {
    const b = bandById.get(id);
    const name = nameById.get(id) ?? `(unknown #${id})`;
    shepherdMap.set(id, {
      personId: id,
      name,
      initials: initialsOf(name),
      bandwidth: b ?? DEFAULT_BANDWIDTH,
      bandwidthSet: b !== undefined,
      volunteerCount: 0,
      connections: [],
    });
  }

  // One connection row per assignment (even if it reaches zero volunteer
  // shepherds — Dan still wants to see what Brian oversees).
  for (const a of assignments) {
    if (!shepherdIds.has(a.shepherdPersonId)) continue;
    const hits = hitsByAssignment.get(a.id) ?? [];
    const dedup = new Map<string, ConnectionPerson>();
    for (const h of hits) {
      if (dedup.has(h.personId)) continue;
      const meta = metaById.get(h.personId);
      dedup.set(h.personId, {
        personId: h.personId,
        name: nameById.get(h.personId) ?? `(unknown #${h.personId})`,
        membershipType: meta?.membershipType ?? null,
        status: meta?.status ?? null,
        lastActivityAt: meta?.lastActivityAt ?? null,
      });
    }
    const people = [...dedup.values()].sort((x, y) =>
      x.name.localeCompare(y.name),
    );
    const s = shepherdMap.get(a.shepherdPersonId);
    if (!s) continue;
    s.connections.push({
      assignmentId: a.id,
      targetKind: a.targetKind,
      targetId: a.targetId,
      targetName: a.targetName,
      note: a.note,
      people,
    });
  }

  // Dedupe for the shepherd's own volunteerCount — a volunteer in two
  // of Brian's teams only counts once.
  for (const s of shepherdMap.values()) {
    const seen = new Set<string>();
    for (const c of s.connections) for (const p of c.people) seen.add(p.personId);
    s.volunteerCount = seen.size;
    s.connections.sort((a, b) => b.people.length - a.people.length);
  }

  return [...shepherdMap.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}
