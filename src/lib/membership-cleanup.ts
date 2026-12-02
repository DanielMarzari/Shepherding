import "server-only";
import { getDb } from "./db";
import { getMembershipAudit } from "./membership-audit";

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
   *  on record. See membership-audit-shared.ts. */
  flags: string[];
  /** How many of the five lanes this person touches right now. */
  laneCount: number;
  memberSince: string | null;
  lastActivityAt: string | null;
  daysSince: number | null;
  /** Null when the sheet said nothing about this person. */
  staff: StaffMark | null;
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
    flagged: number;
    withFeedback: number;
    here: number;
    gone: number;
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

  const rows: CleanupRow[] = audit.rows.map((r) => ({
    pcoId: r.pcoId,
    fullName: r.fullName,
    firstName: r.firstName,
    lastName: r.lastName,
    flags: r.flags,
    laneCount: r.laneCount,
    memberSince: r.memberSince,
    lastActivityAt: r.lastActivityAt,
    daysSince: r.daysSince,
    staff: byPersonId.get(r.pcoId) ?? null,
  }));
  // Surname sort — matches the printed sheet so Dan can skim them side by side.
  rows.sort((a, b) =>
    (a.lastName ?? "").localeCompare(b.lastName ?? "") ||
    (a.firstName ?? "").localeCompare(b.firstName ?? ""),
  );
  nonMember.sort((a, b) => a.fullName.localeCompare(b.fullName));
  unmatched.sort((a, b) => a.name.localeCompare(b.name));

  const totals = {
    members: rows.length,
    flagged: rows.filter((r) => r.flags.length > 0).length,
    withFeedback: rows.filter((r) => r.staff !== null).length,
    here: rows.filter((r) => r.staff?.isHere).length,
    gone: rows.filter((r) => r.staff?.isGone).length,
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

/** Staff and audit disagree in a way worth looking at before anybody
 *  edits PCO. Exported so the UI can use the same rule for its filter. */
export function isConflictRow(r: CleanupRow): boolean {
  if (!r.staff) return false;
  if (r.staff.isHere && r.staff.isGone) return true; // sheet marked both
  if (
    r.staff.isHere &&
    (r.flags.includes("Deceased") ||
      r.flags.includes("Moved out of area") ||
      r.flags.includes("Inactive in PCO"))
  ) {
    return true;
  }
  if (r.staff.isGone && r.laneCount > 0) return true;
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
