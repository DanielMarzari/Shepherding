/** Types and labels shared by the membership audit's query (server) and
 *  its view (client). Deliberately free of any database import: the view is
 *  a client component, and pulling membership-audit.ts into it would drag
 *  better-sqlite3 and node:fs into the browser bundle. */

export const LANE_KEYS = ["w", "s", "c", "g", "o"] as const;
export type LaneKey = (typeof LANE_KEYS)[number];

export const LANE_LABELS: Record<LaneKey, string> = {
  w: "Worship",
  s: "Serve",
  c: "Community",
  g: "Give",
  o: "Outreach",
};

/** The audit shows the three-band vocabulary — Shepherded / Known /
 *  Unknown — while the row still carries the stored four-value
 *  classification. See classification.ts for why both exist. */
export {
  CLASSIFICATIONS,
  CLASS_DESCRIPTION,
  CLASS_LABEL,
  classLabel,
  classOf,
  type Classification,
} from "./classification";

/** Every warning the audit can raise, in the order the dropdown lists
 *  them. These strings ARE the values stored on a row's `flags`, so the
 *  list and the producer cannot drift. */
export const FLAG_TYPES = [
  "Deceased",
  "Moved out of area",
  "Inactive in PCO",
  "Possible duplicate",
  "No membership date",
  "Name looks wrong",
  "No name on record",
] as const;
export type FlagType = (typeof FLAG_TYPES)[number];

/** Last-activity buckets. Open-ended at both ends: `maxDays: null` means
 *  "and older", and `never` catches people the snapshot has no activity
 *  date for at all — which is not the same as "a very long time ago" and
 *  should not sort in with it. */
export const ACTIVITY_BUCKETS: {
  id: string;
  label: string;
  minDays: number;
  maxDays: number | null;
}[] = [
  { id: "30", label: "Last 30 days", minDays: 0, maxDays: 30 },
  { id: "90", label: "30 to 90 days", minDays: 30, maxDays: 90 },
  { id: "365", label: "90 days to a year", minDays: 90, maxDays: 365 },
  { id: "old", label: "Over a year", minDays: 365, maxDays: null },
];
export const NEVER_BUCKET = "never";

export interface AuditPersonRow {
  pcoId: string;
  fullName: string;
  /** The two halves, for a list sorted by surname. Null when PCO has none. */
  firstName: string | null;
  lastName: string | null;
  initials: string;
  lanes: Record<LaneKey, boolean>;
  laneCount: number;
  lastActivityAt: string | null;
  daysSince: number | null;
  connection: string | null;
  /** Data-hygiene notes. Deliberately separate from the lanes: these are
   *  records to fix in PCO, not people to pastor. */
  flags: string[];
  /** Who this person is a possible duplicate OF. Shown beside the flag so
   *  the pair can be judged without opening two tabs. High-confidence
   *  pairs only, and a person can be in more than one. */
  duplicateOf: { pcoId: string; name: string }[];
  /** PCO's "Original Membership Date", as YYYY-MM-DD. Null for anyone it
   *  was never filled in for — which the "No membership date" flag lists. */
  memberSince: string | null;
  /** The last email of the church's they opened or clicked, ever. Kept
   *  apart from lastActivityAt, which is PCO only and never counts email. */
  lastEmailAt: string | null;
  emailDaysSince: number | null;
  /** True when Constant Contact holds a record for them. Without it a
   *  null lastEmailAt could mean either "never opened one" or "was never
   *  on the list", which are different problems with different fixes. */
  inEmailList: boolean;
  /** The other adults in their household, and when PCO last saw each.
   *  Households tend to have one person who signs up, registers and gives
   *  for everyone, so a quiet member beside a spouse seen last week may be
   *  just as involved, only invisible to PCO. */
  household: Array<{
    pcoId: string;
    name: string;
    lastActivityAt: string | null;
    daysSince: number | null;
  }>;
  /** The most recent congregational meeting they voted in, as a year, and
   *  how many they have voted in altogether. Null means no record of them
   *  ever voting: PCO stores nothing for somebody who did not, so absence
   *  IS the "did not vote" — there is no blank-value row to find. */
  lastVotedYear: number | null;
  votesCast: number;
}

/** The meeting fields live on their own PCO tab. Named here so the query
 *  and the page agree on what counts as a vote. */
export const VOTE_TAB = "Congregational Meetings";

export interface MembershipAudit {
  membershipType: string;
  total: number;
  rows: AuditPersonRow[];
  laneTotals: Record<LaneKey, number>;
  /** Index = number of lanes (0‒5). */
  bandTotals: number[];
  /** Every lane combination that actually occurs, commonest first. */
  combos: { key: string; count: number }[];
  connectionTotals: Record<string, number>;
  /** Totals rolled up into the three shown bands. */
  bandTotalsByName: Record<string, number>;
  flaggedTotal: number;
  /** Turnout across this membership type. */
  votes: {
    /** The most recent meeting anybody has a record for, as a year. */
    latestYear: number | null;
    /** Of this type, how many voted in that meeting. */
    votedLatest: number;
    /** How many have never voted in any meeting on record. */
    neverVoted: number;
    /** Voted in at least one of the last three meetings on record. */
    votedRecently: number;
  };
  refreshedAt: string | null;
  /** The org's activity window, in months — what every lane looks back over. */
  activityMonths: number;
  /** Members by the quarter of their last activity, oldest first. Ten years
   *  at most; anything older is counted in `earlier`, and nobody with no
   *  activity at all is in a bar — they are `never`. Built on the server so
   *  the bins agree with the page around them about what "now" is. */
  timeline: {
    bins: Array<{ label: string; year: number; quarter: number; count: number }>;
    earlier: number;
    never: number;
  };
  /** Years from Original Membership Date to last activity, over everybody
   *  who has both. Null until the field has synced for anyone. */
  tenure: TenureStats | null;
  /** Members with no Original Membership Date, and members with one who
   *  have never been active — the two left out of `tenure`. */
  tenureMissingDate: number;
  tenureNeverActive: number;
}

/** A five-number summary, Tukey whiskers: each reaches the furthest point
 *  within 1.5 × the middle half of the box; anything beyond is an outlier
 *  and drawn as its own dot. */
export interface TenureStats {
  n: number;
  q1: number;
  median: number;
  q3: number;
  lo: number;
  hi: number;
  min: number;
  max: number;
  outliers: number[];
}

/** "3 days", "14 months", "2 yr 1 mo" — the column is scanned, not read,
 *  so it stays short and never shows a clock time. */
export function agoLabel(days: number | null): string {
  if (days === null) return "never";
  if (days === 0) return "today";
  if (days === 1) return "1 day";
  if (days < 31) return `${days} days`;
  const months = Math.floor(days / 30.44);
  if (months < 24) return `${months} month${months === 1 ? "" : "s"}`;
  const years = Math.floor(days / 365.25);
  const rem = Math.floor((days - years * 365.25) / 30.44);
  return rem === 0 ? `${years} yr` : `${years} yr ${rem} mo`;
}
