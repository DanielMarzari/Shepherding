import "server-only";
import { getDb } from "./db";

/** Staff feedback on the printed membership audit, matched to pco_people
 *  and joined back against the member roster so the admin sees three
 *  columns in one place: what the system thinks about this person, what
 *  staff said on the printed sheet, and the note they wrote by hand.
 *
 *  The print-and-mark loop is deliberately paper: /membership-audit on
 *  its own asks staff to read a 300-person screen and remember who they
 *  know, which is slower and worse than skimming a printout with a pen.
 *  This page is the other half — bringing those marks back into the
 *  app. */

export interface FeedbackRow {
  /** PCO id for the matched person. Null on an unmatched sheet row. */
  personId: string | null;
  /** Full name — from pco_people when matched, from the sheet when not. */
  fullName: string;
  /** PCO membership type (null for unmatched rows). */
  membershipType: string | null;
  /** The person_activity cell — latest timestamp anywhere in the app. */
  lastActivityAt: string | null;
  /** Classification (shepherded / known / present / unknown), null for
   *  unmatched rows and for matched rows with no person_activity. */
  classification: string | null;
  isHere: boolean;
  isGone: boolean;
  note: string | null;
  /** When the current CSV was uploaded. */
  uploadedAt: string;
}

export interface CleanupSummary {
  /** Everything in the feedback table for this org, matched rows first. */
  rows: FeedbackRow[];
  /** Totals across the current upload. */
  totals: {
    rows: number;
    here: number;
    gone: number;
    withNote: number;
    unmatched: number;
  };
  /** Latest upload time — the whole table's rows share one, since every
   *  upload replaces the lot. */
  latestUploadAt: string | null;
}

export function getCleanupSummary(orgId: number): CleanupSummary {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
         f.person_id      AS personId,
         f.unmatched_name AS unmatchedName,
         f.is_here        AS isHere,
         f.is_gone        AS isGone,
         f.note           AS note,
         f.uploaded_at    AS uploadedAt,
         p.first_name     AS firstName,
         p.last_name      AS lastName,
         p.membership_type AS membershipType,
         pa.last_activity_at AS lastActivityAt,
         pa.classification AS classification
       FROM membership_audit_feedback f
       LEFT JOIN pco_people p
         ON p.org_id = f.org_id AND p.pco_id = f.person_id
       LEFT JOIN person_activity pa
         ON pa.org_id = f.org_id AND pa.person_id = f.person_id
       WHERE f.org_id = ?
       ORDER BY
         f.person_id IS NULL,
         COALESCE(p.last_name, f.unmatched_name) COLLATE NOCASE,
         COALESCE(p.first_name, '') COLLATE NOCASE`,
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
    classification: string | null;
  }>;

  const out: FeedbackRow[] = rows.map((r) => {
    const fullName = r.personId
      ? [r.firstName, r.lastName].filter(Boolean).join(" ") ||
        `(unknown #${r.personId})`
      : (r.unmatchedName ?? "");
    return {
      personId: r.personId,
      fullName,
      membershipType: r.membershipType,
      lastActivityAt: r.lastActivityAt,
      classification: r.classification,
      isHere: r.isHere === 1,
      isGone: r.isGone === 1,
      note: r.note,
      uploadedAt: r.uploadedAt,
    };
  });

  const totals = {
    rows: out.length,
    here: out.filter((r) => r.isHere).length,
    gone: out.filter((r) => r.isGone).length,
    withNote: out.filter((r) => r.note && r.note.length > 0).length,
    unmatched: out.filter((r) => r.personId === null).length,
  };

  const latestUploadAt = out.length > 0 ? out[0].uploadedAt : null;

  return { rows: out, totals, latestUploadAt };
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
    const insertMatched = db.prepare(
      `INSERT INTO membership_audit_feedback
         (org_id, person_id, is_here, is_gone, note)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(org_id, person_id) DO UPDATE SET
         is_here = excluded.is_here,
         is_gone = excluded.is_gone,
         note    = excluded.note`,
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
      `INSERT INTO membership_audit_feedback
         (org_id, unmatched_name, is_here, is_gone, note)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(org_id, unmatched_name) DO UPDATE SET
         is_here = excluded.is_here,
         is_gone = excluded.is_gone,
         note    = excluded.note`,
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
