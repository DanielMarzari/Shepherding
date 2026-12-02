import "server-only";
import { cache } from "react";
import { getDb } from "./db";
import { getSyncSettings } from "./pco";
import { classOf } from "./classification";
import {
  LANE_KEYS,
  VOTE_TAB,
  type AuditPersonRow,
  type LaneKey,
  type MembershipAudit,
  type TenureStats,
} from "./membership-audit-shared";

export * from "./membership-audit-shared";

/** The membership audit, read entirely from the nightly snapshot.
 *
 *  The page this replaced ran a per-person aggregate over every activity
 *  source at request time: 3.6 s on 1,078 members, and it got slower as the
 *  check-in table grew. person_activity already holds the five lane flags
 *  and a classification, so the whole page is one indexed join — measured
 *  at ~25 ms for the same roster.
 *
 *  The cost of that trade is staleness: everything here is as of the last
 *  refresh, which is why `refreshedAt` is returned and shown. A number that
 *  is five minutes stale and labelled is more useful than one that is live
 *  and takes four seconds to arrive.
 */

interface RawRow {
  pcoId: string;
  firstName: string | null;
  lastName: string | null;
  status: string | null;
  inactivatedAt: string | null;
  w: number;
  s: number;
  c: number;
  g: number;
  o: number;
  lastActivityAt: string | null;
  classification: string | null;
  diedOn: string | null;
  memberSince: string | null;
  lastVotedYear: number | null;
  votesCast: number;
  inactiveReason: string | null;
  dupPairs: number;
}

/** PCO's inactive reasons are free text an admin can rename, so match on
 *  the words rather than the exact labels this organisation happens to use. */
export function isDeceasedReason(reason: string | null): boolean {
  return reason != null && /deceas|decease?d|died|death/i.test(reason);
}

export function isMovedAwayReason(reason: string | null): boolean {
  return reason != null && /moved|relocat/i.test(reason);
}

const PLACEHOLDER_NAMES = new Set([
  "test", "tester", "testing", "unknown", "na", "n/a", "none", "tbd", "xxx",
]);

/** Same rule as the name audit: a name is junk when it has no letters, does
 *  not start with one, or is entirely a placeholder word. */
function isJunkName(name: string | null): boolean {
  if (!name) return false;
  const t = name.trim();
  if (t.length === 0) return false;
  if (!/\p{L}/u.test(t)) return true;
  if (!/^\p{L}/u.test(t)) return true;
  return PLACEHOLDER_NAMES.has(t.toLowerCase());
}

const MS_PER_DAY = 86_400_000;

export const getMembershipAudit = cache(getMembershipAuditImpl);

function getMembershipAuditImpl(
  orgId: number,
  membershipType: string,
): MembershipAudit {
  const db = getDb();

  // The duplicate flag comes from a CTE, not a correlated subquery. A pair
  // can name the person in either column, and `WHERE person_a = ? OR
  // person_b = ?` cannot use either index — on real data that scanned 7,293
  // pairs per member and took 5.3 s, slower than the aggregate this page
  // replaced. Flattening both columns once first is 56 ms for the same rows.
  //
  // Only high-confidence pairs count. The low tier holds 6,979 pairs and
  // touches 480 of 1,078 members, which would make "Worth a look" useless;
  // high touches 29.
  //
  // BOTH sides of a pair must hold the membership type being audited. A
  // member who duplicates some first-time visitor's record is a tidiness
  // problem and belongs to /audit/duplicates, which still shows every pair.
  // The question *this* page asks is narrower: are two of these rows the
  // same human, so that the count of members is overstated? Only a pair
  // that is the audited type on both sides can do that.
  const raw = db
    .prepare(
      `WITH same_type AS (
         SELECT dp.person_a, dp.person_b
           FROM duplicate_pairs dp
           JOIN pco_people a
             ON a.org_id = dp.org_id AND a.pco_id = dp.person_a
            AND a.membership_type = ?
           JOIN pco_people b
             ON b.org_id = dp.org_id AND b.pco_id = dp.person_b
            AND b.membership_type = ?
          WHERE dp.org_id = ? AND dp.confidence = 'high'
       ),
       dups AS (
         SELECT person_a AS pid FROM same_type
         UNION
         SELECT person_b FROM same_type
       )
       SELECT
         p.pco_id              AS pcoId,
         p.first_name          AS firstName,
         p.last_name           AS lastName,
         p.status              AS status,
         p.inactivated_at      AS inactivatedAt,
         p.inactive_reason     AS inactiveReason,
         COALESCE(pa.in_worship_lane, 0)   AS w,
         COALESCE(pa.in_serving_lane, 0)   AS s,
         COALESCE(pa.in_community_lane, 0) AS c,
         COALESCE(pa.in_giving_lane, 0)    AS g,
         COALESCE(pa.in_outreach_lane, 0)  AS o,
         pa.last_activity_at   AS lastActivityAt,
         pa.classification     AS classification,
         dod.value_on          AS diedOn,
         omd.value_on          AS memberSince,
         -- Every meeting field's name ends in its year, whatever shape the
         -- rest of it takes ("June 2024", "9/18/2016", "September 2022").
         -- The tab is what identifies them; the year is read off the end.
         (SELECT MAX(CAST(substr(v.field_name, -4) AS INTEGER))
            FROM pco_person_fields v
           WHERE v.org_id = p.org_id AND v.person_id = p.pco_id
             AND v.tab = ?
             AND COALESCE(v.value,'') <> '')          AS lastVotedYear,
         (SELECT COUNT(*)
            FROM pco_person_fields v2
           WHERE v2.org_id = p.org_id AND v2.person_id = p.pco_id
             AND v2.tab = ?
             AND COALESCE(v2.value,'') <> '')         AS votesCast,
         (d.pid IS NOT NULL) AS dupPairs
       FROM pco_people p
       LEFT JOIN person_activity pa
         ON pa.org_id = p.org_id AND pa.person_id = p.pco_id
       LEFT JOIN dups d ON d.pid = p.pco_id
       LEFT JOIN pco_person_fields dod
         ON dod.org_id = p.org_id AND dod.person_id = p.pco_id
        AND dod.field_name = 'Date of Death'
       LEFT JOIN pco_person_fields omd
         ON omd.org_id = p.org_id AND omd.person_id = p.pco_id
        AND omd.field_name = 'Original Membership Date'
      WHERE p.org_id = ? AND p.membership_type = ?`,
    )
    .all(
      membershipType,
      membershipType,
      orgId,
      VOTE_TAB,
      VOTE_TAB,
      orgId,
      membershipType,
    ) as RawRow[];

  // Who each person pairs with, resolved to names in one pass. The column
  // showing "Possible duplicate" without saying duplicate of WHOM made the
  // flag unactionable: you had to go to /audit/duplicates to find out.
  const pairRows = db
    .prepare(
      `SELECT dp.person_a AS a, dp.person_b AS b,
              pa.first_name AS aFirst, pa.last_name AS aLast,
              pb.first_name AS bFirst, pb.last_name AS bLast
         FROM duplicate_pairs dp
         JOIN pco_people pa ON pa.org_id = dp.org_id AND pa.pco_id = dp.person_a
          AND pa.membership_type = ?
         JOIN pco_people pb ON pb.org_id = dp.org_id AND pb.pco_id = dp.person_b
          AND pb.membership_type = ?
        WHERE dp.org_id = ? AND dp.confidence = 'high'`,
    )
    .all(membershipType, membershipType, orgId) as Array<{
    a: string;
    b: string;
    aFirst: string | null;
    aLast: string | null;
    bFirst: string | null;
    bLast: string | null;
  }>;

  const partners = new Map<string, { pcoId: string; name: string }[]>();
  const nameOf = (f: string | null, l: string | null, id: string) =>
    [f?.trim(), l?.trim()].filter(Boolean).join(" ") || `(unknown #${id})`;
  for (const pr of pairRows) {
    const aName = nameOf(pr.aFirst, pr.aLast, pr.a);
    const bName = nameOf(pr.bFirst, pr.bLast, pr.b);
    if (!partners.has(pr.a)) partners.set(pr.a, []);
    if (!partners.has(pr.b)) partners.set(pr.b, []);
    partners.get(pr.a)!.push({ pcoId: pr.b, name: bName });
    partners.get(pr.b)!.push({ pcoId: pr.a, name: aName });
  }

  const now = Date.now();
  const ago = (iso: string | null) =>
    iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / MS_PER_DAY)) : null;

  // The other adults in each member's household, with when PCO last saw
  // them: the Household column. Any membership type — a spouse who never
  // became a member can still be the one signing up for both. Children are
  // left out, and so is anyone PCO has inactive.
  const householdRows = db
    .prepare(
      `SELECT me.person_id AS pid, o.pco_id AS oid,
              o.first_name AS f, o.last_name AS l,
              pa.last_activity_at AS lastAt
         FROM pco_household_memberships me
         JOIN pco_people p
           ON p.org_id = me.org_id AND p.pco_id = me.person_id
          AND p.membership_type = ?
         JOIN pco_household_memberships them
           ON them.org_id = me.org_id AND them.household_id = me.household_id
          AND them.person_id <> me.person_id AND them.pending = 0
         JOIN pco_people o
           ON o.org_id = them.org_id AND o.pco_id = them.person_id
          AND o.is_minor = 0 AND o.inactivated_at IS NULL
          AND LOWER(COALESCE(o.status,'')) <> 'inactive'
         LEFT JOIN person_activity pa
           ON pa.org_id = o.org_id AND pa.person_id = o.pco_id
        WHERE me.org_id = ? AND me.pending = 0`,
    )
    .all(membershipType, orgId) as Array<{
    pid: string;
    oid: string;
    f: string | null;
    l: string | null;
    lastAt: string | null;
  }>;

  // When each member last opened or clicked one of the church's emails —
  // ever, not just in the activity window, so the column can say when.
  // Kept apart from last_activity_at, which is PCO only and never counts
  // email. Only members' contacts are walked, by the (contact, type) index,
  // rather than the org's whole activity table.
  // Whether we hold a Constant Contact record for them at all. "Never
  // opened one" and "was never sent one" are different facts and the
  // column could not tell them apart: both came through as null.
  const inEmailList = new Set<string>();
  for (const r of db
    .prepare(
      `SELECT DISTINCT c.person_id AS pid
         FROM constant_contact_contacts c
         JOIN pco_people p
           ON p.org_id = c.org_id AND p.pco_id = c.person_id
          AND p.membership_type = ?
        WHERE c.org_id = ? AND c.person_id IS NOT NULL`,
    )
    .all(membershipType, orgId) as Array<{ pid: string }>) {
    inEmailList.add(r.pid);
  }

  const lastEmail = new Map<string, string>();
  for (const r of db
    .prepare(
      `SELECT c.person_id AS pid, MAX(a.occurred_at) AS last
         FROM constant_contact_contacts c
         JOIN pco_people p
           ON p.org_id = c.org_id AND p.pco_id = c.person_id
          AND p.membership_type = ?
         JOIN constant_contact_activity a
           ON a.org_id = c.org_id AND a.contact_id = c.contact_id
          AND a.activity_type IN ('open','click')
        WHERE c.org_id = ?
        GROUP BY c.person_id`,
    )
    .all(membershipType, orgId) as Array<{
    pid: string;
    last: string | null;
  }>) {
    if (r.last) lastEmail.set(r.pid, r.last);
  }

  const household = new Map<string, AuditPersonRow["household"]>();
  for (const h of householdRows) {
    const list = household.get(h.pid) ?? household.set(h.pid, []).get(h.pid)!;
    // Two shared households would list the same person twice.
    if (list.some((x) => x.pcoId === h.oid)) continue;
    list.push({
      pcoId: h.oid,
      name: nameOf(h.f, h.l, h.oid),
      lastActivityAt: h.lastAt,
      daysSince: ago(h.lastAt),
    });
  }

  const refreshed = db
    .prepare(
      `SELECT MAX(refreshed_at) AS at FROM person_activity WHERE org_id = ?`,
    )
    .get(orgId) as { at: string | null } | undefined;

  const laneTotals: Record<LaneKey, number> = { w: 0, s: 0, c: 0, g: 0, o: 0 };
  const bandTotals = [0, 0, 0, 0, 0, 0];
  const comboCounts = new Map<string, number>();
  const connectionTotals: Record<string, number> = {};
  const bandTotalsByName: Record<string, number> = {};
  let flaggedTotal = 0;

  // Only flag a missing membership date once the field has synced for
  // somebody. Before that, every member lacks one and the warning would
  // say nothing but "the sync has not run".
  const membershipDateSynced = raw.some((r) => r.memberSince);

  const rows: AuditPersonRow[] = raw.map((r) => {
    const lanes: Record<LaneKey, boolean> = {
      w: r.w === 1,
      s: r.s === 1,
      c: r.c === 1,
      g: r.g === 1,
      o: r.o === 1,
    };
    let laneCount = 0;
    let comboKey = "";
    for (const k of LANE_KEYS) {
      if (lanes[k]) {
        laneTotals[k]++;
        laneCount++;
        comboKey += k;
      }
    }
    bandTotals[laneCount]++;
    comboCounts.set(comboKey, (comboCounts.get(comboKey) ?? 0) + 1);

    const cls = r.classification;
    if (cls) connectionTotals[cls] = (connectionTotals[cls] ?? 0) + 1;
    const band = classOf(cls);
    bandTotalsByName[band] = (bandTotalsByName[band] ?? 0) + 1;

    const first = r.firstName?.trim() || null;
    const last = r.lastName?.trim() || null;
    const fullName = [first, last].filter(Boolean).join(" ") || `(unknown #${r.pcoId})`;

    const flags: string[] = [];
    const statusLower = (r.status ?? "").toLowerCase();
    // PCO has no deceased status and no deceased membership type. It
    // records a death as the *inactive reason* on the person — one of the
    // organisation's own list of reasons, alongside "Moved Out of Area".
    // The "Date of Death" custom field reads like it should be the record
    // and this flag used to trust it alone, which found 4 people out of the
    // 143 PCO actually has marked. Either one counts now; the reason is
    // what almost always carries it.
    //
    // Since this page is Members only, being marked at all means the roster
    // still counts them as a member, which is the point of the flag.
    // Exactly the string in FLAG_TYPES, with no date appended: the
    // warnings dropdown matches flags by equality, so a variable suffix
    // would quietly make this one unfilterable.
    if (r.diedOn || isDeceasedReason(r.inactiveReason)) {
      flags.push("Deceased");
    }
    // Inactive *because they left the area*. Someone who moved away should
    // have come off the roster when they went, so this is a membership
    // question rather than the general "inactive" one — and it reads as a
    // reason to act, which "Inactive in PCO" does not.
    if (isMovedAwayReason(r.inactiveReason)) {
      flags.push("Moved out of area");
    }
    if (statusLower === "inactive" || r.inactivatedAt) flags.push("Inactive in PCO");
    if (!first && !last) flags.push("No name on record");
    else if (isJunkName(first) || isJunkName(last)) flags.push("Name looks wrong");
    const duplicateOf = partners.get(r.pcoId) ?? [];
    if (duplicateOf.length > 0) flags.push("Possible duplicate");
    if (membershipDateSynced && !r.memberSince) flags.push("No membership date");
    const emailAt = lastEmail.get(r.pcoId) ?? null;
    const emailDays = ago(emailAt);
    if (flags.length) flaggedTotal++;

    const daysSince = r.lastActivityAt
      ? Math.max(0, Math.floor((now - Date.parse(r.lastActivityAt)) / MS_PER_DAY))
      : null;

    return {
      pcoId: r.pcoId,
      fullName,
      firstName: first,
      lastName: last,
      initials:
        ((first?.[0] ?? "") + (last?.[0] ?? "")).toUpperCase() || "??",
      lanes,
      laneCount,
      lastActivityAt: r.lastActivityAt,
      daysSince,
      connection: cls,
      flags,
      duplicateOf,
      memberSince: r.memberSince,
      lastEmailAt: emailAt,
      inEmailList: inEmailList.has(r.pcoId),
      emailDaysSince: emailDays,
      household: household.get(r.pcoId) ?? [],
      lastVotedYear: r.lastVotedYear ?? null,
      votesCast: r.votesCast ?? 0,
    };
  });

  // Turnout. The latest meeting is read from the data rather than from
  // the calendar: the 2026 field exists in PCO with nobody in it, and a
  // meeting nobody has voted in yet is not one anybody has missed.
  const latestYear = getDb()
    .prepare(
      `SELECT MAX(CAST(substr(field_name, -4) AS INTEGER)) AS y
         FROM pco_person_fields
        WHERE org_id = ? AND tab = ? AND COALESCE(value,'') <> ''`,
    )
    .get(orgId, VOTE_TAB) as { y: number | null } | undefined;
  const latest = latestYear?.y ?? null;
  const votes = {
    latestYear: latest,
    votedLatest:
      latest === null ? 0 : rows.filter((r) => r.lastVotedYear === latest).length,
    neverVoted: rows.filter((r) => r.lastVotedYear === null).length,
    // Three meetings, not three years: they are roughly annual but the
    // one-off votes are not, and counting back by year would skip them.
    votedRecently:
      latest === null
        ? 0
        : rows.filter(
            (r) => r.lastVotedYear !== null && r.lastVotedYear >= latest - 2,
          ).length,
  };

  const combos = [...comboCounts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.length - b.key.length);

  return {
    membershipType,
    total: rows.length,
    rows,
    votes,
    laneTotals,
    bandTotals,
    combos,
    connectionTotals,
    bandTotalsByName,
    flaggedTotal,
    refreshedAt: refreshed?.at ?? null,
    activityMonths: getSyncSettings(orgId).activityMonths,
    timeline: activityTimeline(rows, now),
    tenure: membershipDateSynced ? tenureStats(rows) : null,
    tenureMissingDate: rows.filter((r) => !r.memberSince).length,
    tenureNeverActive: rows.filter((r) => r.memberSince && !r.lastActivityAt).length,
  };
}

const TIMELINE_YEARS = 10;
const QUARTER_NAMES = ["Jan–Mar", "Apr–Jun", "Jul–Sep", "Oct–Dec"];

/** Members per quarter of last activity, from ten years back to now. Every
 *  quarter gets a bar, empty or not, so the axis is time and a gap reads as
 *  a gap. */
function activityTimeline(rows: AuditPersonRow[], now: number): MembershipAudit["timeline"] {
  const today = new Date(now);
  const endIdx = today.getUTCFullYear() * 4 + Math.floor(today.getUTCMonth() / 3);
  const startIdx = endIdx - TIMELINE_YEARS * 4 + 1;
  const counts = new Array(endIdx - startIdx + 1).fill(0) as number[];
  let earlier = 0;
  let never = 0;
  for (const r of rows) {
    if (!r.lastActivityAt) {
      never++;
      continue;
    }
    const d = new Date(r.lastActivityAt);
    if (Number.isNaN(d.getTime())) {
      never++;
      continue;
    }
    const idx = d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3);
    if (idx < startIdx) earlier++;
    else counts[Math.min(idx, endIdx) - startIdx]++;
  }
  return {
    bins: counts.map((count, i) => {
      const idx = startIdx + i;
      const year = Math.floor(idx / 4);
      const quarter = idx % 4;
      return { label: `${QUARTER_NAMES[quarter]} ${year}`, year, quarter, count };
    }),
    earlier,
    never,
  };
}

/** Years from Original Membership Date to last activity, summarized. A
 *  negative span — last seen before the date they joined — is kept: it is a
 *  record that needs looking at, and dropping it would hide that. */
function tenureStats(rows: AuditPersonRow[]): TenureStats | null {
  const years = rows
    .filter((r) => r.memberSince && r.lastActivityAt)
    .map(
      (r) =>
        (Date.parse(r.lastActivityAt as string) - Date.parse(r.memberSince as string)) /
        (MS_PER_DAY * 365.25),
    )
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => a - b);
  if (years.length === 0) return null;
  // Linear interpolation between closest ranks — what most tools mean by
  // a quartile, so the numbers match a spreadsheet's.
  const q = (p: number) => {
    const pos = (years.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return years[lo] + (years[hi] - years[lo]) * (pos - lo);
  };
  const q1 = q(0.25);
  const q3 = q(0.75);
  const fence = 1.5 * (q3 - q1);
  const inside = years.filter((y) => y >= q1 - fence && y <= q3 + fence);
  return {
    n: years.length,
    q1,
    median: q(0.5),
    q3,
    lo: inside[0] ?? q1,
    hi: inside[inside.length - 1] ?? q3,
    min: years[0],
    max: years[years.length - 1],
    outliers: years.filter((y) => y < q1 - fence || y > q3 + fence),
  };
}
