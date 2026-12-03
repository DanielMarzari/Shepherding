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
  /** Names of the PCO tag groups this person is in, apart from
   *  "Shepherding" itself — a rough proxy for which ministries they
   *  already serve in. Alphabetical. */
  ministries: string[];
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

/** PCO tag group id for "Shepherding" — excluded from the ministries
 *  list because every volunteer shepherd is in it by definition. */
const SHEPHERDING_TAG_GROUP_ID = "2979684";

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

  // One shot: every volunteer shepherd's other tag-group names. Joined
  // on pco_person_tags → pco_tags → pco_tag_groups, scoped to the 127
  // volunteer-shepherd person ids. Returning the tag-group NAME (the
  // "ministry" level) rather than individual tags keeps the chip list
  // readable — a VBX volunteer has one "VBX Volunteers" chip, not a
  // dozen role-specific ones.
  const ministriesByPerson = new Map<string, Set<string>>();
  if (rows.length > 0) {
    const placeholders = rows.map(() => "?").join(",");
    const tagRows = db
      .prepare(
        `SELECT pt.person_id, tg.name AS group_name
           FROM pco_person_tags pt
           JOIN pco_tags t ON t.org_id = pt.org_id AND t.pco_id = pt.tag_id
           JOIN pco_tag_groups tg ON tg.org_id = t.org_id AND tg.pco_id = t.tag_group_id
          WHERE pt.org_id = ?
            AND pt.person_id IN (${placeholders})
            AND tg.tags_for = 'person'
            AND t.tag_group_id <> ?`,
      )
      .all(
        orgId,
        ...rows.map((r) => r.pco_id),
        SHEPHERDING_TAG_GROUP_ID,
      ) as Array<{ person_id: string; group_name: string | null }>;
    for (const t of tagRows) {
      if (!t.group_name) continue;
      const set = ministriesByPerson.get(t.person_id) ?? new Set<string>();
      set.add(t.group_name);
      ministriesByPerson.set(t.person_id, set);
    }
  }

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
    const ministries = [...(ministriesByPerson.get(r.pco_id) ?? [])].sort(
      (a, b) => a.localeCompare(b),
    );
    return {
      pcoId: r.pco_id,
      fullName,
      firstName,
      lastName,
      membershipType: r.membership_type,
      status: r.status,
      lastActivityAt: r.last_activity_at,
      ministries,
    };
  });

  out.sort((a, b) => a.fullName.localeCompare(b.fullName));
  return out;
}
