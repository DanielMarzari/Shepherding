import "server-only";
import { getDb } from "./db";
import { decryptJson } from "./encryption";

/** The PCO tag that identifies a volunteer shepherd. The tag lives in the
 *  Shepherding tag group (pco_id 2979684) and is what Faith Church uses to
 *  mark lay shepherds who are not on the paid staff list. */
export const VOLUNTEER_SHEPHERD_TAG_ID = "14138880";

export interface VolunteerShepherdRow {
  pcoId: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  membershipType: string | null;
  status: string | null;
  lastActivityAt: string | null;
}

interface PIIBlob {
  first_name?: string | null;
  last_name?: string | null;
}

interface RawRow {
  pco_id: string;
  enc_pii: string | null;
  first_name: string | null;
  last_name: string | null;
  membership_type: string | null;
  status: string | null;
  last_activity_at: string | null;
}

export function listVolunteerShepherds(
  orgId: number,
): VolunteerShepherdRow[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.pco_id, p.enc_pii, p.first_name, p.last_name,
              p.membership_type, p.status, p.last_activity_at
         FROM pco_person_tags pt
         JOIN pco_people p ON p.org_id = pt.org_id AND p.pco_id = pt.person_id
        WHERE pt.org_id = ? AND pt.tag_id = ?`,
    )
    .all(orgId, VOLUNTEER_SHEPHERD_TAG_ID) as RawRow[];

  const out: VolunteerShepherdRow[] = rows.map((r) => {
    // Plaintext columns were back-filled in migration 0074. Prefer them,
    // fall back to the encrypted blob for rows the backfill missed.
    let firstName = r.first_name;
    let lastName = r.last_name;
    if (!firstName || !lastName) {
      const pii = decryptJson<PIIBlob>(r.enc_pii) ?? {};
      firstName = firstName ?? pii.first_name ?? null;
      lastName = lastName ?? pii.last_name ?? null;
    }
    const fullName =
      [firstName, lastName].filter(Boolean).join(" ") ||
      `(unknown #${r.pco_id})`;
    return {
      pcoId: r.pco_id,
      fullName,
      firstName,
      lastName,
      membershipType: r.membership_type,
      status: r.status,
      lastActivityAt: r.last_activity_at,
    };
  });

  out.sort((a, b) => a.fullName.localeCompare(b.fullName));
  return out;
}
