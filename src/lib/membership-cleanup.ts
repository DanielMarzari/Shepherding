import "server-only";
import { getDb } from "./db";
import { isDeceasedReason, isMovedAwayReason } from "./membership-audit";
import { PCOClient, type PCOResource } from "./pco-client";
import { getDecryptedCreds } from "./pco";
import { ccApiGet, ccApiPost } from "./constant-contact";

/** The /membership-cleanup page: every Member from the audit shown
 *  beside staff's marks on the printed sheet, so the admin can see where
 *  the two disagree, where the sheet confirms what the audit already
 *  flagged, and which names on the sheet never matched a PCO row.
 *
 *  The print-and-mark loop is deliberately paper: /membership-audit on
 *  its own asks staff to read a 300-person screen and remember who they
 *  know, which is slower and worse than skimming a printout with a pen.
 *  This page is the other half — bringing those marks back into the
 *  app. */

const MEMBERSHIP_TYPE = "Member";

export interface StaffMark {
  isHere: boolean;
  isGone: boolean;
  note: string | null;
}

export interface CleanupRow {
  pcoId: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  /** From the audit: Deceased, Moved out of area, Inactive in PCO,
   *  Possible duplicate, No membership date, Name looks wrong, No name
   *  on record. See membership-audit-shared.ts. Not shown by default
   *  but kept for filters that cross-check the sheet against the audit. */
  flags: string[];
  /** How many of the five lanes this person touches right now. */
  laneCount: number;
  memberSince: string | null;
  lastActivityAt: string | null;
  daysSince: number | null;
  /** The sheet's Here column for this member. False when the sheet
   *  didn't mention them at all. */
  isHere: boolean;
  /** The sheet's Gone column, same convention. */
  isGone: boolean;
  /** Neither column ticked — either staff left it blank or the row
   *  wasn't on the sheet. For download-and-ask purposes, both read the
   *  same: we don't know whether this person is still around. */
  isUnknown: boolean;
  /** The handwritten note, or null. */
  staffMark: string | null;
  /** "Emeritus" has appeared on the sheet as a handwritten mark — four
   *  rows on the 2026-12-01 run. Surfaced as its own column because it
   *  is a formal designation, not shorthand for Gone. */
  isEmeritus: boolean;
}

export interface NonMemberFeedbackRow {
  pcoId: string;
  fullName: string;
  membershipType: string | null;
  staff: StaffMark;
}

/** Feedback whose PCO match IS a Member but who has activity in the
 *  past year, so they no longer belong on the inactive audit. Usually
 *  means they were quiet when the sheet was printed and have come back
 *  since. */
export interface ActiveFeedbackRow {
  pcoId: string;
  fullName: string;
  lastActivityAt: string | null;
  staff: StaffMark;
}

export interface UnmatchedFeedbackRow {
  name: string;
  staff: StaffMark;
}

export interface CleanupSummary {
  membershipType: string;
  /** Inactive Members only: rows where person_activity is null or
   *  last_activity_at is older than a year. Active Members don't belong
   *  on this page — they're already engaged. */
  rows: CleanupRow[];
  /** Active Members the sheet nevertheless marked — they've had
   *  activity in the past year, so they're off the audit now. Surfaced
   *  here so staff who marked them still see their mark. */
  activeMember: ActiveFeedbackRow[];
  /** Feedback on PCO people whose membership_type isn't the audited one.
   *  Usually empty; shows up when staff marked a Contributor or former
   *  Member on the printed sheet. */
  nonMember: NonMemberFeedbackRow[];
  /** Names on the sheet that didn't resolve to any PCO row. */
  unmatched: UnmatchedFeedbackRow[];
  /** Latest upload time — every row in one upload shares it. */
  latestUploadAt: string | null;
  /** When the audit's underlying snapshot was last rebuilt. */
  refreshedAt: string | null;
  /** The cutoff used to decide "inactive" — ISO timestamp one year
   *  before this request. */
  inactiveCutoff: string;
  totals: {
    members: number;
    here: number;
    gone: number;
    unknown: number;
    withMark: number;
    emeritus: number;
    flagged: number;
    conflicts: number;
    activeMember: number;
    unmatched: number;
    nonMember: number;
  };
}

export function getCleanupSummary(orgId: number): CleanupSummary {
  const db = getDb();
  const inactiveCutoff = new Date(
    Date.now() - 365 * 24 * 60 * 60 * 1000,
  ).toISOString();

  // Inactive Members only: no person_activity row, or last_activity_at
  // older than a year. Members with recent activity are already engaged
  // and don't belong on this cleanup page — the printed audit that
  // this page reconciles against is filtered exactly the same way.
  //
  // Lean Members-with-flags query. Rebuilt here instead of calling
  // getMembershipAudit because that function fires two correlated
  // subqueries per row for vote data (lastVotedYear, votesCast) this
  // page doesn't show, and the pair of extra lookups × ~1000 Members
  // × first-load disk I/O added ~800 ms on prod. The flag set below is
  // the subset isConflictRow depends on (Deceased, Moved out of area,
  // Inactive in PCO); the audit page remains the place to go for the
  // richer set (duplicates, membership date, junk names).
  const peopleRows = db
    .prepare(
      `SELECT
         p.pco_id          AS pcoId,
         p.first_name      AS firstName,
         p.last_name       AS lastName,
         p.status          AS status,
         p.inactivated_at  AS inactivatedAt,
         p.inactive_reason AS inactiveReason,
         COALESCE(pa.in_worship_lane,   0)
           + COALESCE(pa.in_serving_lane,   0)
           + COALESCE(pa.in_community_lane, 0)
           + COALESCE(pa.in_giving_lane,    0)
           + COALESCE(pa.in_outreach_lane,  0) AS laneCount,
         pa.last_activity_at AS lastActivityAt,
         dod.value_on        AS diedOn
       FROM pco_people p
       LEFT JOIN person_activity pa
         ON pa.org_id = p.org_id AND pa.person_id = p.pco_id
       LEFT JOIN pco_person_fields dod
         ON dod.org_id = p.org_id AND dod.person_id = p.pco_id
        AND dod.field_name = 'Date of Death'
       WHERE p.org_id = ? AND p.membership_type = ?
         AND (pa.last_activity_at IS NULL OR pa.last_activity_at < ?)`,
    )
    .all(orgId, MEMBERSHIP_TYPE, inactiveCutoff) as Array<{
    pcoId: string;
    firstName: string | null;
    lastName: string | null;
    status: string | null;
    inactivatedAt: string | null;
    inactiveReason: string | null;
    laneCount: number;
    lastActivityAt: string | null;
    diedOn: string | null;
  }>;

  const refreshed = db
    .prepare("SELECT MAX(refreshed_at) AS at FROM person_activity WHERE org_id = ?")
    .get(orgId) as { at: string | null } | undefined;

  const feedbackRows = db
    .prepare(
      `SELECT f.person_id AS personId, f.unmatched_name AS unmatchedName,
              f.is_here AS isHere, f.is_gone AS isGone, f.note AS note,
              f.uploaded_at AS uploadedAt,
              p.first_name AS firstName, p.last_name AS lastName,
              p.membership_type AS membershipType,
              pa.last_activity_at AS lastActivityAt
         FROM membership_audit_feedback f
         LEFT JOIN pco_people p
           ON p.org_id = f.org_id AND p.pco_id = f.person_id
         LEFT JOIN person_activity pa
           ON pa.org_id = f.org_id AND pa.person_id = f.person_id
        WHERE f.org_id = ?`,
    )
    .all(orgId) as Array<{
    personId: string | null;
    unmatchedName: string | null;
    isHere: number;
    isGone: number;
    note: string | null;
    uploadedAt: string;
    firstName: string | null;
    lastName: string | null;
    membershipType: string | null;
    lastActivityAt: string | null;
  }>;

  // Split feedback four ways:
  //   inactive Member  → attach to the main table row
  //   active  Member   → own section, "marked but off the audit now"
  //   non-Member       → nonMember section
  //   no PCO match     → unmatched section
  const byPersonId = new Map<string, StaffMark>();
  const activeMember: ActiveFeedbackRow[] = [];
  const nonMember: NonMemberFeedbackRow[] = [];
  const unmatched: UnmatchedFeedbackRow[] = [];
  let latestUploadAt: string | null = null;
  const inactiveMemberIds = new Set(peopleRows.map((r) => r.pcoId));
  for (const f of feedbackRows) {
    const mark: StaffMark = {
      isHere: f.isHere === 1,
      isGone: f.isGone === 1,
      note: f.note,
    };
    if (!latestUploadAt || f.uploadedAt > latestUploadAt) latestUploadAt = f.uploadedAt;
    if (f.personId) {
      if (inactiveMemberIds.has(f.personId)) {
        byPersonId.set(f.personId, mark);
      } else if (f.membershipType === MEMBERSHIP_TYPE) {
        activeMember.push({
          pcoId: f.personId,
          fullName:
            [f.firstName, f.lastName].filter(Boolean).join(" ") ||
            `(unknown #${f.personId})`,
          lastActivityAt: f.lastActivityAt,
          staff: mark,
        });
      } else {
        nonMember.push({
          pcoId: f.personId,
          fullName:
            [f.firstName, f.lastName].filter(Boolean).join(" ") ||
            `(unknown #${f.personId})`,
          membershipType: f.membershipType,
          staff: mark,
        });
      }
    } else if (f.unmatchedName) {
      unmatched.push({ name: f.unmatchedName, staff: mark });
    }
  }

  const now = Date.now();
  const MS_PER_DAY = 86_400_000;
  const rows: CleanupRow[] = peopleRows.map((r) => {
    const mark = byPersonId.get(r.pcoId) ?? null;
    const isHere = mark?.isHere === true;
    const isGone = mark?.isGone === true;
    const firstName = r.firstName?.trim() || null;
    const lastName = r.lastName?.trim() || null;
    const fullName =
      [firstName, lastName].filter(Boolean).join(" ") || `(unknown #${r.pcoId})`;

    const flags: string[] = [];
    if (r.diedOn || isDeceasedReason(r.inactiveReason)) flags.push("Deceased");
    if (isMovedAwayReason(r.inactiveReason)) flags.push("Moved out of area");
    if ((r.status ?? "").toLowerCase() === "inactive" || r.inactivatedAt) {
      flags.push("Inactive in PCO");
    }

    const daysSince = r.lastActivityAt
      ? Math.max(0, Math.floor((now - Date.parse(r.lastActivityAt)) / MS_PER_DAY))
      : null;

    return {
      pcoId: r.pcoId,
      fullName,
      firstName,
      lastName,
      flags,
      laneCount: r.laneCount,
      memberSince: null,
      lastActivityAt: r.lastActivityAt,
      daysSince,
      isHere,
      isGone,
      isUnknown: !isHere && !isGone,
      staffMark: mark?.note ?? null,
      isEmeritus: /\bemeritus\b/i.test(mark?.note ?? ""),
    };
  });
  // Surname sort — matches the printed sheet so Dan can skim them side by side.
  rows.sort((a, b) =>
    (a.lastName ?? "").localeCompare(b.lastName ?? "") ||
    (a.firstName ?? "").localeCompare(b.firstName ?? ""),
  );
  activeMember.sort((a, b) => a.fullName.localeCompare(b.fullName));
  nonMember.sort((a, b) => a.fullName.localeCompare(b.fullName));
  unmatched.sort((a, b) => a.name.localeCompare(b.name));

  const totals = {
    members: rows.length,
    here: rows.filter((r) => r.isHere).length,
    gone: rows.filter((r) => r.isGone).length,
    unknown: rows.filter((r) => r.isUnknown).length,
    withMark: rows.filter((r) => r.staffMark && r.staffMark.length > 0).length,
    emeritus: rows.filter((r) => r.isEmeritus).length,
    flagged: rows.filter((r) => r.flags.length > 0).length,
    conflicts: rows.filter(isConflictRow).length,
    activeMember: activeMember.length,
    unmatched: unmatched.length,
    nonMember: nonMember.length,
  };

  return {
    membershipType: MEMBERSHIP_TYPE,
    rows,
    activeMember,
    nonMember,
    unmatched,
    latestUploadAt,
    refreshedAt: refreshed?.at ?? null,
    inactiveCutoff,
    totals,
  };
}

// ── Email download ──────────────────────────────────────────────────

export type EmailScope = "here" | "gone" | "unknown" | "mark" | "emeritus" | "all";

export interface EmailExport {
  scope: EmailScope;
  rows: Array<{
    pcoId: string;
    fullName: string;
    email: string;
    staffMark: string | null;
  }>;
  /** Members matching the scope with no @-address on their PCO record. */
  missing: Array<{ pcoId: string; fullName: string }>;
}

export class CleanupExportError extends Error {}

function rowsMatchingScope(summary: CleanupSummary, scope: EmailScope): CleanupRow[] {
  switch (scope) {
    case "here":
      return summary.rows.filter((r) => r.isHere);
    case "gone":
      return summary.rows.filter((r) => r.isGone);
    case "unknown":
      return summary.rows.filter((r) => r.isUnknown);
    case "mark":
      return summary.rows.filter((r) => r.staffMark && r.staffMark.length > 0);
    case "emeritus":
      return summary.rows.filter((r) => r.isEmeritus);
    case "all":
      return summary.rows;
  }
}

/** Fetch the @-addresses PCO has on file for a set of person_ids.
 *  PCO stores emails on their own records, not pco_person_emails (which
 *  holds only HMAC hashes for look-up — no plaintext at rest). We never
 *  store these; they live only in this one response. */
async function fetchEmailsFromPco(
  orgId: number,
  personIds: string[],
): Promise<Map<string, string[]>> {
  const creds = getDecryptedCreds(orgId);
  if (!creds) {
    throw new CleanupExportError(
      "PCO isn't connected — can't fetch emails without credentials.",
    );
  }
  const client = new PCOClient({ appId: creds.appId, secret: creds.secret });

  // Batch via `where[id]=1,2,…`. PCO accepts comma-separated id lists;
  // 25 per call keeps the URL well under any proxy limit and still
  // gets ~300 members in a dozen requests. The paginate helper handles
  // its own backoff/rate limits.
  const CHUNK = 25;
  const emailsByPerson = new Map<string, string[]>();
  for (let i = 0; i < personIds.length; i += CHUNK) {
    const chunk = personIds.slice(i, i + CHUNK);
    const path = `/people/v2/people?where[id]=${chunk.join(",")}&include=emails&per_page=100`;
    for await (const { page } of client.paginate<PCOResource>(path)) {
      const emailById = new Map<string, string>();
      for (const inc of page.included ?? []) {
        if (inc.type !== "Email") continue;
        const addr = (inc.attributes as Record<string, unknown> | undefined)?.address;
        if (typeof addr === "string" && addr.includes("@")) {
          emailById.set(inc.id, addr.trim());
        }
      }
      const arr = Array.isArray(page.data) ? page.data : [page.data];
      for (const p of arr) {
        const rels = p.relationships ?? {};
        const emailRel = rels.emails?.data;
        const ids: string[] = Array.isArray(emailRel)
          ? emailRel.map((r) => r.id)
          : emailRel
            ? [emailRel.id]
            : [];
        const addrs: string[] = [];
        for (const id of ids) {
          const addr = emailById.get(id);
          if (addr) addrs.push(addr);
        }
        if (addrs.length) emailsByPerson.set(p.id, [...new Set(addrs)]);
      }
    }
  }
  return emailsByPerson;
}

export async function buildEmailExport(
  orgId: number,
  scope: EmailScope,
): Promise<EmailExport> {
  const summary = getCleanupSummary(orgId);
  const matching = rowsMatchingScope(summary, scope);
  if (matching.length === 0) {
    return { scope, rows: [], missing: [] };
  }
  const emails = await fetchEmailsFromPco(
    orgId,
    matching.map((r) => r.pcoId),
  );
  const rows: EmailExport["rows"] = [];
  const missing: EmailExport["missing"] = [];
  for (const r of matching) {
    const addrs = emails.get(r.pcoId);
    if (!addrs || addrs.length === 0) {
      missing.push({ pcoId: r.pcoId, fullName: r.fullName });
      continue;
    }
    for (const addr of addrs) {
      rows.push({
        pcoId: r.pcoId,
        fullName: r.fullName,
        email: addr,
        staffMark: r.staffMark,
      });
    }
  }
  return { scope, rows, missing };
}

/** Render an EmailExport as a CSV string with a BOM so Excel picks up
 *  UTF-8 on the first open. */
export function emailExportToCsv(ex: EmailExport): string {
  const esc = (v: string) =>
    /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  const lines = ["Name,Email,Staff mark"];
  for (const r of ex.rows) {
    lines.push([esc(r.fullName), esc(r.email), esc(r.staffMark ?? "")].join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

// ── Constant Contact push ────────────────────────────────────────────

/** First-run test list name. Hardcoded so Dan can identify and delete
 *  the test list himself. Nothing here deletes anything in CC. */
export const CC_TEST_LIST_NAME = "Shepherdly Test";

export interface CcPushResult {
  listId: string;
  listName: string;
  /** True when the list already existed with this name (we reused it);
   *  false when we created it just now. */
  listExisted: boolean;
  /** Members we successfully upserted into CC and added to the list.
   *  One row per email address — a member with two PCO emails gets two. */
  added: Array<{ pcoId: string; fullName: string; email: string; contactId: string | null }>;
  /** Members matching the scope with no email on PCO. */
  missingEmail: Array<{ pcoId: string; fullName: string }>;
  /** Email addresses CC rejected (malformed, blocked, etc). */
  rejected: Array<{ pcoId: string; fullName: string; email: string; reason: string }>;
}

export class CcPushError extends Error {}

interface CcListLookup {
  lists?: Array<{ list_id: string; name: string }>;
}
interface CcListCreateResponse {
  list_id: string;
  name: string;
}
interface CcSignupResponse {
  contact_id?: string;
}

/** Find a list by exact name match. CC's `GET /contact_lists` paginates;
 *  we bail out early once we see a match since a list name is unique
 *  within an account. */
async function findCcListByName(
  orgId: number,
  name: string,
): Promise<{ list_id: string; name: string } | null> {
  const want = name.trim().toLowerCase();
  // Pull up to 1000 lists. The church's account is small; the paging
  // is here only so a mega-tenant wouldn't silently miss one.
  let after: string | null = null;
  for (let i = 0; i < 20; i++) {
    const path = `/contact_lists?limit=500&include_count=false${after ? `&cursor=${encodeURIComponent(after)}` : ""}`;
    const res = await ccApiGet<CcListLookup & { _links?: { next?: { href?: string } } }>(
      orgId,
      path,
    );
    if (!res.ok) {
      throw new CcPushError(
        `Looking up Constant Contact lists failed (${res.status}): ${res.error}`,
      );
    }
    for (const l of res.data.lists ?? []) {
      if ((l.name ?? "").trim().toLowerCase() === want) return l;
    }
    const nextHref = (res.data as { _links?: { next?: { href?: string } } })._links?.next?.href;
    if (!nextHref) return null;
    const m = /cursor=([^&]+)/.exec(nextHref);
    if (!m) return null;
    after = decodeURIComponent(m[1]);
  }
  return null;
}

async function createCcList(
  orgId: number,
  name: string,
): Promise<{ list_id: string; name: string }> {
  const res = await ccApiPost<CcListCreateResponse>(orgId, "/contact_lists", {
    name,
    description: "Created by Shepherdly for testing the membership-cleanup → Constant Contact export.",
    favorite: false,
  });
  if (!res.ok) {
    throw new CcPushError(
      `Creating "${name}" in Constant Contact failed (${res.status}): ${res.error}`,
    );
  }
  return res.data;
}

/** Upsert a contact and add it to a list via CC's sign-up-form endpoint,
 *  which is the only v3 call that creates if-new and updates if-exists
 *  in a single round-trip. Uses permission_to_send=implicit on the
 *  reasoning that these are the church's own members and we're pushing
 *  from an admin, not from a public form. */
async function upsertCcContactWithListMembership(
  orgId: number,
  args: {
    email: string;
    firstName: string | null;
    lastName: string | null;
    listId: string;
  },
): Promise<{ contactId: string | null }> {
  const body: Record<string, unknown> = {
    email_address: args.email,
    list_memberships: [args.listId],
  };
  if (args.firstName) body.first_name = args.firstName.slice(0, 50);
  if (args.lastName) body.last_name = args.lastName.slice(0, 50);
  const res = await ccApiPost<CcSignupResponse>(
    orgId,
    "/contacts/sign_up_form",
    body,
  );
  if (!res.ok) {
    throw new CcPushError(
      `Adding ${args.email} failed (${res.status}): ${res.error}`,
    );
  }
  return { contactId: res.data.contact_id ?? null };
}

/** Push the current filter's members into a named CC list.
 *
 *  Idempotent on the list (reused by name when it already exists) and
 *  on the contacts (sign_up_form upserts by email and silently no-ops
 *  when a contact is already on the list). Nothing here deletes
 *  anything in Constant Contact — the admin is the only one who can
 *  undo the test list. */
export async function pushScopeToConstantContact(
  orgId: number,
  scope: EmailScope,
  listName: string,
): Promise<CcPushResult> {
  const summary = getCleanupSummary(orgId);
  const matching = rowsMatchingScope(summary, scope);
  if (matching.length === 0) {
    throw new CcPushError("No members match that filter — nothing to push.");
  }

  // 1. Find or create the list.
  let list = await findCcListByName(orgId, listName);
  let listExisted = true;
  if (!list) {
    list = await createCcList(orgId, listName);
    listExisted = false;
  }

  // 2. Fetch emails for the filtered members from PCO. Same path as
  //    the CSV export uses — PCO is the only place we have plaintext.
  const emails = await fetchEmailsFromPco(
    orgId,
    matching.map((r) => r.pcoId),
  );

  // 3. Upsert each contact and attach to the list. Done one at a time
  //    because CC's rate limits (4 req/sec on standard tier) are not
  //    worth a batching dance for the handful of rows a test list
  //    will carry.
  const added: CcPushResult["added"] = [];
  const missingEmail: CcPushResult["missingEmail"] = [];
  const rejected: CcPushResult["rejected"] = [];
  for (const r of matching) {
    const addrs = emails.get(r.pcoId) ?? [];
    if (addrs.length === 0) {
      missingEmail.push({ pcoId: r.pcoId, fullName: r.fullName });
      continue;
    }
    for (const email of addrs) {
      try {
        const { contactId } = await upsertCcContactWithListMembership(orgId, {
          email,
          firstName: r.firstName,
          lastName: r.lastName,
          listId: list.list_id,
        });
        added.push({
          pcoId: r.pcoId,
          fullName: r.fullName,
          email,
          contactId,
        });
      } catch (e) {
        rejected.push({
          pcoId: r.pcoId,
          fullName: r.fullName,
          email,
          reason: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }

  return {
    listId: list.list_id,
    listName: list.name,
    listExisted,
    added,
    missingEmail,
    rejected,
  };
}

/** Staff and audit disagree in a way worth looking at before anybody
 *  edits PCO. Exported so the UI can use the same rule for its filter.
 *
 *  Two cases, both about the staff-marked sheet being internally or
 *  externally inconsistent:
 *
 *    1. The sheet has BOTH Here and Gone ticked — a transcription slip
 *       (or two reviewers disagreed on the paper), either way someone
 *       has to read the row again.
 *
 *    2. The sheet marked Here, but PCO's record has them Deceased,
 *       Moved out of area, or Inactive. If staff are right, PCO is
 *       wrong. If PCO is right, staff are seeing someone else by the
 *       same name.
 *
 *  Explicitly NOT a conflict: "Gone on the sheet, still in an engagement
 *  lane". A person's lane membership comes from person_activity, which
 *  can keep somebody flagged in a lane years after their last touch —
 *  and this page shows Members whose last touch was over a year ago, so
 *  lane status tells us nothing about whether they're still around. */
export function isConflictRow(r: CleanupRow): boolean {
  if (r.isHere && r.isGone) return true;
  if (
    r.isHere &&
    (r.flags.includes("Deceased") ||
      r.flags.includes("Moved out of area") ||
      r.flags.includes("Inactive in PCO"))
  ) {
    return true;
  }
  return false;
}

// ── CSV upload ───────────────────────────────────────────────────────

export class CleanupUploadError extends Error {}

interface ParsedCsvRow {
  rawName: string;
  isHere: boolean;
  isGone: boolean;
  note: string | null;
}

/** Parse the Name, Here, Gone, Handwritten Marks sheet. Quoted fields
 *  are handled (every name has a comma). Returns parsed rows and any
 *  lines that couldn't be parsed. */
function parseCsv(text: string): { rows: ParsedCsvRow[]; errors: string[] } {
  // Normalise newlines; the OCR'd file has been seen with CR-LF and
  // trailing blank lines. Split into records on bare newlines, after
  // handling quoted fields.
  const records = splitCsvRecords(text);
  const errors: string[] = [];
  const out: ParsedCsvRow[] = [];
  let header: string[] | null = null;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.every((c) => c.trim() === "")) continue;
    if (!header) {
      header = rec.map((c) => c.trim().toLowerCase());
      // Expect: name, here, gone, handwritten marks
      if (
        header[0] !== "name" ||
        header[1] !== "here" ||
        header[2] !== "gone"
      ) {
        throw new CleanupUploadError(
          'The first row must be "Name,Here,Gone,Handwritten Marks".',
        );
      }
      continue;
    }
    const rawName = (rec[0] ?? "").trim();
    if (!rawName) continue;
    out.push({
      rawName,
      isHere: cellMarked(rec[1]),
      isGone: cellMarked(rec[2]),
      note: (rec[3] ?? "").trim() || null,
    });
  }
  return { rows: out, errors };
}

function cellMarked(cell: string | undefined): boolean {
  const v = (cell ?? "").trim().toLowerCase();
  return v === "x" || v === "yes" || v === "1" || v === "true";
}

/** A minimal CSV record splitter with quote handling. Enough for
 *  Name,Here,Gone,Handwritten Marks sheets; not a full RFC-4180 parser. */
function splitCsvRecords(text: string): string[][] {
  const records: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuote) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuote = false;
        }
      } else {
        field += c;
      }
    } else {
      if (c === '"') {
        inQuote = true;
      } else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field);
        records.push(row);
        row = [];
        field = "";
      } else {
        field += c;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  return records;
}

interface MatchResult {
  matched: Array<{
    personId: string;
    isHere: boolean;
    isGone: boolean;
    note: string | null;
  }>;
  unmatched: Array<{
    rawName: string;
    isHere: boolean;
    isGone: boolean;
    note: string | null;
  }>;
  /** Names that had more than one pco_people row (same first+last). The
   *  admin sees these so they can disambiguate upstream rather than us
   *  silently picking one. */
  ambiguous: Array<{ rawName: string; count: number }>;
}

function matchRows(orgId: number, parsed: ParsedCsvRow[]): MatchResult {
  const db = getDb();
  const result: MatchResult = { matched: [], unmatched: [], ambiguous: [] };
  // Scope the match to the audited membership type. Without this, the
  // same first+last on an inactive non-Member — a former visitor, a
  // duplicate record that never got its type fixed — counts as a second
  // candidate and the row goes to "ambiguous", even though the printed
  // sheet was generated from exactly this one Members list.
  //
  // When more than one Member shares the name, the sheet is the
  // tiebreaker by construction: it comes from the audit's inactive
  // filter, so the row on the sheet is the Member who's been quiet
  // long enough to be on it. We pick the inactive candidate (no
  // person_activity row OR last_activity_at older than a year). If TWO
  // or more candidates fit that rule, the duplicate-of-a-duplicate case,
  // and the row goes to ambiguous for the admin to resolve by hand.
  const lookup = db.prepare(
    `SELECT p.pco_id          AS pcoId,
            pa.last_activity_at AS lastActivityAt
       FROM pco_people p
       LEFT JOIN person_activity pa
         ON pa.org_id = p.org_id AND pa.person_id = p.pco_id
      WHERE p.org_id = ?
        AND p.membership_type = ?
        AND LOWER(TRIM(p.first_name)) = LOWER(TRIM(?))
        AND LOWER(TRIM(p.last_name))  = LOWER(TRIM(?))`,
  );
  const inactiveCutoffIso = new Date(
    Date.now() - 365 * 24 * 60 * 60 * 1000,
  ).toISOString();
  for (const row of parsed) {
    const pair = splitLastFirst(row.rawName);
    if (!pair) {
      result.unmatched.push({
        rawName: row.rawName,
        isHere: row.isHere,
        isGone: row.isGone,
        note: row.note,
      });
      continue;
    }
    const [lastName, firstName] = pair;
    const matches = lookup.all(orgId, MEMBERSHIP_TYPE, firstName, lastName) as Array<{
      pcoId: string;
      lastActivityAt: string | null;
    }>;
    const picked = pickInactiveCandidate(matches, inactiveCutoffIso);
    if (picked.kind === "one") {
      result.matched.push({
        personId: picked.pcoId,
        isHere: row.isHere,
        isGone: row.isGone,
        note: row.note,
      });
    } else if (picked.kind === "none") {
      result.unmatched.push({
        rawName: row.rawName,
        isHere: row.isHere,
        isGone: row.isGone,
        note: row.note,
      });
    } else {
      result.ambiguous.push({ rawName: row.rawName, count: picked.count });
      result.unmatched.push({
        rawName: row.rawName,
        isHere: row.isHere,
        isGone: row.isGone,
        note: row.note,
      });
    }
  }
  return result;
}

/** Decide which of N same-named Members the sheet row belongs to. */
function pickInactiveCandidate(
  matches: Array<{ pcoId: string; lastActivityAt: string | null }>,
  inactiveCutoffIso: string,
):
  | { kind: "one"; pcoId: string }
  | { kind: "none" }
  | { kind: "ambiguous"; count: number } {
  if (matches.length === 0) return { kind: "none" };
  if (matches.length === 1) return { kind: "one", pcoId: matches[0].pcoId };
  const inactive = matches.filter(
    (m) => m.lastActivityAt === null || m.lastActivityAt < inactiveCutoffIso,
  );
  if (inactive.length === 1) return { kind: "one", pcoId: inactive[0].pcoId };
  // Either zero inactive (the whole group is active — the sheet still
  // picked someone, we just can't tell which) or two-plus inactive
  // (true duplicate). The count reported back is the total, so the
  // admin sees how messy the row is.
  return { kind: "ambiguous", count: matches.length };
}

/** Split "Lastname, Firstname" into its two halves. Returns null for
 *  anything else — including the "Firstname Lastname, Firstname Lastname"
 *  two-name-in-one-cell case on row 71 of the 2026-12-01 sheet. */
function splitLastFirst(name: string): [string, string] | null {
  const comma = name.indexOf(",");
  if (comma < 0) return null;
  const last = name.slice(0, comma).trim();
  const rest = name.slice(comma + 1).trim();
  if (!last || !rest) return null;
  // Guard against "Firstname Lastname, Firstname Lastname" — a real
  // last name has no internal space (for us, today). If BOTH halves
  // contain spaces, this is almost certainly two names in one cell.
  if (/\s/.test(last) && /\s/.test(rest)) return null;
  // And against a second comma: we only split on the first.
  if (rest.includes(",")) return null;
  return [last, rest];
}

export interface UploadResult {
  totalParsed: number;
  matched: number;
  unmatched: number;
  ambiguous: Array<{ rawName: string; count: number }>;
}

/** Replace all of this org's feedback rows from a freshly parsed sheet.
 *  Previous rows are dropped in the same transaction, so a failed upload
 *  cannot leave the table half-rewritten. */
export function replaceFeedbackFromCsv(
  orgId: number,
  csvText: string,
): UploadResult {
  const { rows: parsed } = parseCsv(csvText);
  if (parsed.length === 0) {
    throw new CleanupUploadError(
      "The CSV had no rows after the header — nothing to save.",
    );
  }
  const { matched, unmatched, ambiguous } = matchRows(orgId, parsed);
  const db = getDb();
  const tx = db.transaction(() => {
    db.prepare("DELETE FROM membership_audit_feedback WHERE org_id = ?").run(
      orgId,
    );
    // DELETE above clears the table for this org, so straight INSERTs
    // work. OR IGNORE handles two sheet rows that resolve to the same
    // person (same name twice on the printout) or the same unmatched
    // string — keep the first, drop the rest rather than refusing the
    // whole upload. ON CONFLICT ... DO UPDATE won't compile here anyway:
    // the unique indexes are partial (WHERE person_id IS NOT NULL /
    // WHERE unmatched_name IS NOT NULL), and SQLite's upsert needs the
    // partial-index WHERE to be repeated.
    const insertMatched = db.prepare(
      `INSERT OR IGNORE INTO membership_audit_feedback
         (org_id, person_id, is_here, is_gone, note)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const m of matched) {
      insertMatched.run(
        orgId,
        m.personId,
        m.isHere ? 1 : 0,
        m.isGone ? 1 : 0,
        m.note,
      );
    }
    const insertUnmatched = db.prepare(
      `INSERT OR IGNORE INTO membership_audit_feedback
         (org_id, unmatched_name, is_here, is_gone, note)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const u of unmatched) {
      insertUnmatched.run(
        orgId,
        u.rawName,
        u.isHere ? 1 : 0,
        u.isGone ? 1 : 0,
        u.note,
      );
    }
  });
  tx();
  return {
    totalParsed: parsed.length,
    matched: matched.length,
    unmatched: unmatched.length,
    ambiguous,
  };
}
