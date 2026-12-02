import "server-only";
import { getDb } from "./db";
import { getMembershipAudit } from "./membership-audit";
import { PCOClient, type PCOResource } from "./pco-client";
import { getDecryptedCreds } from "./pco";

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

export interface UnmatchedFeedbackRow {
  name: string;
  staff: StaffMark;
}

export interface CleanupSummary {
  membershipType: string;
  rows: CleanupRow[];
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
  totals: {
    members: number;
    here: number;
    gone: number;
    unknown: number;
    withMark: number;
    emeritus: number;
    flagged: number;
    conflicts: number;
    unmatched: number;
    nonMember: number;
  };
}

export function getCleanupSummary(orgId: number): CleanupSummary {
  const audit = getMembershipAudit(orgId, MEMBERSHIP_TYPE);
  const db = getDb();
  const feedbackRows = db
    .prepare(
      `SELECT f.person_id AS personId, f.unmatched_name AS unmatchedName,
              f.is_here AS isHere, f.is_gone AS isGone, f.note AS note,
              f.uploaded_at AS uploadedAt,
              p.first_name AS firstName, p.last_name AS lastName,
              p.membership_type AS membershipType
         FROM membership_audit_feedback f
         LEFT JOIN pco_people p
           ON p.org_id = f.org_id AND p.pco_id = f.person_id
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
  }>;

  // Split feedback into (a) matched to a Member, (b) matched to someone
  // of a different membership type, (c) unmatched to any PCO row.
  const byPersonId = new Map<string, StaffMark>();
  const nonMember: NonMemberFeedbackRow[] = [];
  const unmatched: UnmatchedFeedbackRow[] = [];
  let latestUploadAt: string | null = null;
  const auditIds = new Set(audit.rows.map((r) => r.pcoId));
  for (const f of feedbackRows) {
    const mark: StaffMark = {
      isHere: f.isHere === 1,
      isGone: f.isGone === 1,
      note: f.note,
    };
    if (!latestUploadAt || f.uploadedAt > latestUploadAt) latestUploadAt = f.uploadedAt;
    if (f.personId) {
      if (auditIds.has(f.personId)) {
        byPersonId.set(f.personId, mark);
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

  const rows: CleanupRow[] = audit.rows.map((r) => {
    const mark = byPersonId.get(r.pcoId) ?? null;
    const isHere = mark?.isHere === true;
    const isGone = mark?.isGone === true;
    return {
      pcoId: r.pcoId,
      fullName: r.fullName,
      firstName: r.firstName,
      lastName: r.lastName,
      flags: r.flags,
      laneCount: r.laneCount,
      memberSince: r.memberSince,
      lastActivityAt: r.lastActivityAt,
      daysSince: r.daysSince,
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
    unmatched: unmatched.length,
    nonMember: nonMember.length,
  };

  return {
    membershipType: MEMBERSHIP_TYPE,
    rows,
    nonMember,
    unmatched,
    latestUploadAt,
    refreshedAt: audit.refreshedAt,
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

/** Staff and audit disagree in a way worth looking at before anybody
 *  edits PCO. Exported so the UI can use the same rule for its filter. */
export function isConflictRow(r: CleanupRow): boolean {
  if (r.isHere && r.isGone) return true; // sheet marked both
  if (
    r.isHere &&
    (r.flags.includes("Deceased") ||
      r.flags.includes("Moved out of area") ||
      r.flags.includes("Inactive in PCO"))
  ) {
    return true;
  }
  if (r.isGone && r.laneCount > 0) return true;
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
  const lookup = db.prepare(
    `SELECT pco_id FROM pco_people
      WHERE org_id = ?
        AND LOWER(TRIM(first_name)) = LOWER(TRIM(?))
        AND LOWER(TRIM(last_name))  = LOWER(TRIM(?))`,
  );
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
    const matches = lookup.all(orgId, firstName, lastName) as Array<{
      pco_id: string;
    }>;
    if (matches.length === 1) {
      result.matched.push({
        personId: matches[0].pco_id,
        isHere: row.isHere,
        isGone: row.isGone,
        note: row.note,
      });
    } else if (matches.length === 0) {
      result.unmatched.push({
        rawName: row.rawName,
        isHere: row.isHere,
        isGone: row.isGone,
        note: row.note,
      });
    } else {
      result.ambiguous.push({ rawName: row.rawName, count: matches.length });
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
