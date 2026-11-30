"use client";

import { useMemo, useRef, useState } from "react";
import {
  ACTIVITY_BUCKETS,
  CLASSIFICATIONS,
  CLASS_LABEL,
  classOf,
  FLAG_TYPES,
  LANE_KEYS,
  LANE_LABELS,
  NEVER_BUCKET,
  type AuditPersonRow,
  type LaneKey,
  type Classification,
  type MembershipAudit,
  agoLabel,
} from "@/lib/membership-audit-shared";
import { printDocument } from "@/lib/print-document";
import { ActivityTimeline, TenureBox } from "./charts";
import { FilterDropdown } from "@/components/FilterDropdown";

const PCO_PERSON = "https://people.planningcenteronline.com/people/";

/** The coverage strip's bands. Lightness climbs with lane count and the
 *  "no lane" band is the one warm colour on the page, so the shape reads
 *  without relying on hue — amber vs blues differ in lightness too. */
const BAND_STYLE = [
  { bg: "var(--warn-soft-bg)", fg: "var(--warn-soft-fg)" },
  { bg: "color-mix(in srgb, var(--accent) 14%, transparent)", fg: "var(--fg)" },
  { bg: "color-mix(in srgb, var(--accent) 30%, transparent)", fg: "var(--fg)" },
  { bg: "color-mix(in srgb, var(--accent) 48%, transparent)", fg: "var(--fg)" },
  { bg: "color-mix(in srgb, var(--accent) 70%, transparent)", fg: "var(--accent-fg)" },
  { bg: "var(--accent)", fg: "var(--accent-fg)" },
];

type SortKey = "name" | "days" | "email" | "voted" | "flags";

export function MembershipAuditView({ audit }: { audit: MembershipAudit }) {
  const [lanes, setLanes] = useState<Set<LaneKey>>(new Set());
  const [bands, setBands] = useState<Set<number>>(new Set());
  const [connections, setConnections] = useState<Set<string>>(new Set());
  const [warnings, setWarnings] = useState<Set<string>>(new Set());
  const [activity, setActivity] = useState<Set<string>>(new Set());
  const [hhActivity, setHhActivity] = useState<Set<string>>(new Set());
  /** "", "latest", "recent", "lapsed", "never" — turnout, not a date. */
  const [voted, setVoted] = useState<Set<string>>(new Set());
  const latestVoteYear = audit.votes.latestYear;
  /** Worksheet columns, in print order. Kept here rather than in the menu
   *  so a choice survives closing it. */
  const [printCols, setPrintCols] = useState<string[]>(DEFAULT_PRINT_COLUMNS);
  /** Chosen, not derived. The default set needs the wider page, but a
   *  shorter one reads better upright and that is nobody's business but
   *  the person printing it. */
  const [printLandscape, setPrintLandscape] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  // Exactly one of the two reference panels can be open. They sit between
  // the filter card and the table rather than floating over it: both are
  // things you read while looking at the numbers, not menus you dismiss.
  const [panel, setPanel] = useState<"bylane" | "legend" | null>(null);
  // Opens sorted by name. Longest-silence-first is the better worklist
  // order, but it made the page look like a list of problems before you
  // had asked it anything; the column header is one click away.
  const [sort, setSort] = useState<SortKey>("name");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  // "count" = commonest first; "lanes" = W S C G O bit order, so every
  // combination containing Worship groups together, then Serve, and so on.
  const [comboSort, setComboSort] = useState<"count" | "lanes">("count");

  const anyFilter =
    lanes.size > 0 ||
    bands.size > 0 ||
    connections.size > 0 ||
    warnings.size > 0 ||
    activity.size > 0 ||
    hhActivity.size > 0;

  /** How many rows carry each warning, and how many fall in each activity
   *  bucket. Computed off the unfiltered roster so the dropdown counts stay
   *  put while you narrow — a count that moves as you filter reads as a bug. */
  const warningTotals = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of audit.rows) for (const f of r.flags) out[f] = (out[f] ?? 0) + 1;
    return out;
  }, [audit.rows]);

  const activityTotals = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of audit.rows) {
      const id = bucketOf(r.daysSince);
      out[id] = (out[id] ?? 0) + 1;
    }
    return out;
  }, [audit.rows]);

  const hhActivityTotals = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of audit.rows) {
      const id = householdBucket(r);
      out[id] = (out[id] ?? 0) + 1;
    }
    return out;
  }, [audit.rows]);

  const visible = useMemo(() => {
    const out = audit.rows.filter((r) => {
      for (const k of lanes) if (!r.lanes[k]) return false;
      if (bands.size && !bands.has(r.laneCount)) return false;
      if (connections.size && !connections.has(classOf(r.connection))) return false;
      if (warnings.size && !r.flags.some((f) => warnings.has(f))) return false;
      if (activity.size && !activity.has(bucketOf(r.daysSince))) return false;
      if (hhActivity.size && !hhActivity.has(householdBucket(r))) return false;
      if (
        voted.size &&
        ![...voted].some((v) => matchesVoted(r, v, latestVoteYear))
      ) {
        return false;
      }
      return true;
    });
    const sign = dir === "asc" ? 1 : -1;
    return out.sort((a, b) => {
      switch (sort) {
        case "name":
          return a.fullName.localeCompare(b.fullName) * sign;
        case "flags":
          return (a.flags.length - b.flags.length) * sign;
        case "email": {
          const ad = a.emailDaysSince ?? Number.MAX_SAFE_INTEGER;
          const bd = b.emailDaysSince ?? Number.MAX_SAFE_INTEGER;
          return (ad - bd) * sign;
        }
        case "voted": {
          // Never voted sorts as the longest gap, not as year zero.
          const ay = a.lastVotedYear ?? -1;
          const by = b.lastVotedYear ?? -1;
          return (by - ay) * sign;
        }
        default: {
          // Never-active sorts as the longest silence, not as zero.
          const ad = a.daysSince ?? Number.MAX_SAFE_INTEGER;
          const bd = b.daysSince ?? Number.MAX_SAFE_INTEGER;
          return (ad - bd) * sign;
        }
      }
    });
  }, [audit.rows, lanes, bands, connections, warnings, activity, hhActivity, voted, latestVoteYear, sort, dir]);

  function toggleSort(k: SortKey) {
    if (sort === k) setDir(dir === "asc" ? "desc" : "asc");
    else {
      setSort(k);
      setDir(k === "name" ? "asc" : "desc");
    }
  }

  function reset() {
    setLanes(new Set());
    setBands(new Set());
    setConnections(new Set());
    setWarnings(new Set());
    setActivity(new Set());
    setHhActivity(new Set());
  }

  function applyCombo(key: string) {
    const next = new Set<LaneKey>();
    for (const ch of key) next.add(ch as LaneKey);
    setLanes(next);
    setBands(key === "" ? new Set([0]) : new Set());
    setOpen(null);
  }

  const sortedCombos = useMemo(() => {
    const list = audit.combos.slice();
    if (comboSort === "count") return list;
    // Bit order with Worship highest, so sorting descending groups every
    // W combination first, then S, and so on — 10000, 01000, 00100…
    const mask = (k: string) =>
      LANE_KEYS.reduce(
        (acc, lane, i) =>
          acc + (k.includes(lane) ? 1 << (LANE_KEYS.length - 1 - i) : 0),
        0,
      );
    return list.sort((a, b) => mask(b.key) - mask(a.key));
  }, [audit.combos, comboSort]);

  const readout = (() => {
    const bits: string[] = [];
    if (bands.size) bits.push(`in ${phraseBands(bands)}`);
    if (lanes.size)
      bits.push(
        `including ${[...lanes].map((k) => LANE_LABELS[k]).join(" + ")}`,
      );
    if (connections.size)
      bits.push([...connections].map((c) => CLASS_LABEL[c as Classification]).join(" or "));
    if (warnings.size) bits.push([...warnings].join(" or ").toLowerCase());
    if (activity.size)
      bits.push(
        [...activity]
          .map((id) => labelForBucket(id).toLowerCase())
          .join(" or "),
      );
    if (hhActivity.size)
      bits.push(
        `household: ${[...hhActivity]
          .map((id) => labelForHouseholdBucket(id).toLowerCase())
          .join(" or ")}`,
      );
    return bits.length ? bits.join(" · ") : "everything";
  })();

  return (
    <div
      className="space-y-4"
      onClick={() => {
        setOpen(null);
        setPanel(null);
      }}
    >
      <div className="rounded-lg border border-border-soft bg-bg-elev px-5 py-4 space-y-3">
        <div className="grid gap-x-8 gap-y-5 lg:grid-cols-[3fr_2fr] pt-3 pb-2">
          <ActivityTimeline timeline={audit.timeline} />
          <TenureBox
            tenure={audit.tenure}
            missingDate={audit.tenureMissingDate}
            neverActive={audit.tenureNeverActive}
          />
        </div>

        {/* Coverage strip. Read-only on purpose: it is a picture of the
            shape, and the "Lanes active" dropdown is the filter. Making it
            both meant a click could silently narrow the table while you
            were only trying to read it.

            Each band is named directly above itself. The right-hand bands
            are too narrow to sit a label over — 5 lanes is 30 of 1,078,
            about 24px — so those labels lift slightly and drop a leader
            line onto their band rather than tilting to fit. */}
        <div>
          <div className="text-[10px] uppercase tracking-wider text-subtle mb-1.5">
            Lanes per member
          </div>
          <div className="relative h-10">
            {(() => {
              const pct = (n: number) => (n / Math.max(1, audit.total)) * 100;
              return audit.bandTotals.map((n, i) => {
                if (n === 0) return null;
                const w = pct(n);
                // Where this band starts: the widths of every band before
                // it. Summed afresh rather than carried in a running total,
                // which the compiler rejects — a callback reassigning an
                // outer variable reads to it as a side effect of render.
                const start = audit.bandTotals
                  .slice(0, i)
                  .reduce((sum, m) => sum + pct(m), 0);
                const mid = start + w / 2;
                const tight = w < 9;
                return (
                  <span
                    key={i}
                    style={{ left: `${mid}%` }}
                    className="absolute bottom-0 -translate-x-1/2 flex flex-col items-center"
                  >
                    <span className="text-[11px] font-medium text-muted whitespace-nowrap">
                      {bandName(i)}
                    </span>
                    {tight && (
                      <span
                        aria-hidden="true"
                        className="w-px h-3 bg-border-soft"
                      />
                    )}
                  </span>
                );
              });
            })()}
          </div>
          <div
            role="img"
            aria-label={audit.bandTotals
              .map((n, i) => (n === 0 ? null : `${n} ${bandName(i)}`))
              .filter(Boolean)
              .join(", ")}
            className="flex h-8 rounded-md overflow-hidden border border-border-soft"
          >
            {audit.bandTotals.map((n, i) => {
              if (n === 0) return null;
              const w = (n / Math.max(1, audit.total)) * 100;
              const st = BAND_STYLE[i];
              return (
                <div
                  key={i}
                  style={{ width: `${w}%`, background: st.bg, color: st.fg }}
                  className="flex items-center justify-center text-[11px] font-bold tnum overflow-hidden"
                >
                  {w >= 5 ? n.toLocaleString() : ""}
                </div>
              );
            })}
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-wider text-subtle">
              Lanes
            </span>
            <div className="flex gap-1">
              {LANE_KEYS.map((k) => {
                const on = lanes.has(k);
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setLanes(toggled(lanes, k))}
                    aria-pressed={on}
                    title={`${LANE_LABELS[k]} — ${audit.laneTotals[k].toLocaleString()} members`}
                    className={`w-7 h-7 rounded font-bold text-[11px] flex items-center justify-center border transition-colors ${
                      on
                        ? "bg-accent text-[var(--accent-fg)] border-accent"
                        : "border-dashed border-border-soft text-subtle hover:text-fg hover:border-fg/40"
                    }`}
                  >
                    {k.toUpperCase()}
                    <span className="sr-only">
                      {" "}
                      {LANE_LABELS[k]}, {audit.laneTotals[k]} members
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <FilterDropdown
            id="bands"
            label="Lanes active"
            value={bands.size ? phraseBands(bands) : "any"}
            open={open === "bands"}
            setOpen={setOpen}
            items={audit.bandTotals
              .map((n, i) => ({ n, i }))
              .filter((b) => b.n > 0)
              .map((b) => ({
                id: String(b.i),
                label:
                  b.i === 0 ? "In no lane" : `${b.i} lane${b.i === 1 ? "" : "s"}`,
                count: b.n,
                checked: bands.has(b.i),
              }))}
            onToggle={(id) => setBands(toggled(bands, Number(id)))}
          />
          <FilterDropdown
            id="activity"
            label="Last activity"
            value={
              activity.size
                ? [...activity].map(labelForBucket).join(" or ")
                : "any"
            }
            open={open === "activity"}
            setOpen={setOpen}
            items={[
              ...ACTIVITY_BUCKETS.map((b) => ({
                id: b.id,
                label: b.label,
                count: activityTotals[b.id] ?? 0,
                checked: activity.has(b.id),
              })),
              {
                id: NEVER_BUCKET,
                label: "Never active",
                count: activityTotals[NEVER_BUCKET] ?? 0,
                checked: activity.has(NEVER_BUCKET),
              },
            ].filter((i) => i.count > 0)}
            onToggle={(id) => setActivity(toggled(activity, id))}
          />
          <FilterDropdown
            id="hhActivity"
            label="Household activity"
            value={
              hhActivity.size
                ? [...hhActivity].map(labelForHouseholdBucket).join(" or ")
                : "any"
            }
            open={open === "hhActivity"}
            setOpen={setOpen}
            items={[...ACTIVITY_BUCKETS.map((b) => b.id), NEVER_BUCKET, NO_HOUSEHOLD]
              .map((id) => ({
                id,
                label: labelForHouseholdBucket(id),
                count: hhActivityTotals[id] ?? 0,
                checked: hhActivity.has(id),
              }))
              .filter((i) => i.count > 0)}
            onToggle={(id) => setHhActivity(toggled(hhActivity, id))}
          />
          <FilterDropdown
            id="voted"
            label="Voted"
            value={
              voted.size ? [...voted].map(labelForVoted).join(" or ") : "any"
            }
            open={open === "voted"}
            setOpen={setOpen}
            items={VOTE_BUCKETS.map((id) => ({
              id,
              label: labelForVoted(id),
              count: audit.rows.filter((r) => matchesVoted(r, id, latestVoteYear))
                .length,
              checked: voted.has(id),
            })).filter((i) => i.count > 0)}
            onToggle={(id) => setVoted(toggled(voted, id))}
          />
          <FilterDropdown
            id="connection"
            label="Connection"
            value={
              connections.size
                ? [...connections].map((c) => CLASS_LABEL[c as Classification]).join(" or ")
                : "any"
            }
            open={open === "connection"}
            setOpen={setOpen}
            items={CLASSIFICATIONS.filter(
              (b: Classification) => (audit.bandTotalsByName[b] ?? 0) > 0,
            ).map((b: Classification) => ({
              id: b,
              label: CLASS_LABEL[b],
              count: audit.bandTotalsByName[b] ?? 0,
              checked: connections.has(b),
            }))}
            onToggle={(id) => setConnections(toggled(connections, id))}
          />

          <div className="ml-auto flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <PanelButton
              label="See by lane"
              active={panel === "bylane"}
              onClick={() => setPanel(panel === "bylane" ? null : "bylane")}
            />
            <PanelButton
              label="How is activity measured?"
              active={panel === "legend"}
              onClick={() => setPanel(panel === "legend" ? null : "legend")}
            />
          </div>
        </div>

        {/* Readout + the cleaning toggle, where the sort control used to be */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border-soft">
          <span className="text-base font-semibold tnum">
            {visible.length.toLocaleString()}
          </span>
          <span className="text-[13px] text-muted">members · {readout}</span>
          {anyFilter && (
            <button
              type="button"
              onClick={reset}
              className="text-xs text-muted hover:text-fg underline ml-2"
            >
              Clear
            </button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <WarningsDropdown
              open={open === "warnings"}
              setOpen={setOpen}
              totals={warningTotals}
              selected={warnings}
              onToggle={(f) => setWarnings(toggled(warnings, f))}
              anyTotal={audit.flaggedTotal}
            />
            <button
              type="button"
              onClick={() => exportRows(visible, audit.membershipType)}
              className="flex items-center gap-2 rounded-md border border-border-soft bg-bg px-3 py-1.5 text-[13px] hover:bg-bg-elev-2"
              title="Downloads exactly the rows showing now, with the filters applied"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M12 3v12M7 11l5 5 5-5M5 21h14" />
              </svg>
              Export
              <span className="tnum text-subtle">{visible.length.toLocaleString()}</span>
            </button>
            <PrintMenu
              open={open === "print"}
              setOpen={setOpen}
              disabled={visible.length === 0}
              count={visible.length}
              onPrint={(by) =>
                printRoster(
                  visible,
                  by,
                  audit.membershipType,
                  readout,
                  printCols,
                  printLandscape,
                )
              }
              picked={printCols}
              setPicked={setPrintCols}
              landscape={printLandscape}
              setLandscape={setPrintLandscape}
            />
          </div>
        </div>
      </div>

      {/* Turnout. A congregational vote is the one act of membership that
          is recorded for everybody and asked of everybody, so a member who
          has never cast one is a different kind of quiet from one who is
          simply not in a group. */}
      {audit.votes.latestYear !== null && (
        <p className="text-xs text-muted leading-relaxed px-1">
          Of {audit.total.toLocaleString()} {audit.membershipType.toLowerCase()}
          {audit.total === 1 ? "" : "s"},{" "}
          <button
            type="button"
            onClick={() => setVoted(toggled(voted, "latest"))}
            className="text-fg font-medium tnum hover:text-accent underline decoration-dotted"
          >
            {audit.votes.votedLatest.toLocaleString()}
          </button>{" "}
          voted at the {audit.votes.latestYear} meeting and{" "}
          <button
            type="button"
            onClick={() => setVoted(toggled(voted, "recent"))}
            className="text-fg font-medium tnum hover:text-accent underline decoration-dotted"
          >
            {audit.votes.votedRecently.toLocaleString()}
          </button>{" "}
          in the last three.{" "}
          <button
            type="button"
            onClick={() => setVoted(toggled(voted, "never"))}
            className="text-warn-soft-fg font-medium tnum hover:underline decoration-dotted"
          >
            {audit.votes.neverVoted.toLocaleString()}
          </button>{" "}
          have never voted in any meeting on record.
        </p>
      )}

      {/* One expanding reference block, between the filters and the table */}
      {panel !== null && (
        <div
          className="rounded-lg border border-accent/40 bg-bg-elev px-5 py-4"
          onClick={(e) => e.stopPropagation()}
        >
          {panel === "bylane" ? (
            <ByLanePanel
              audit={audit}
              comboSort={comboSort}
              setComboSort={setComboSort}
              sortedCombos={sortedCombos}
              lanes={lanes}
              onToggleLane={(k) => setLanes(toggled(lanes, k))}
              onPickCombo={applyCombo}
            />
          ) : (
            <LaneLegend activityMonths={audit.activityMonths} />
          )}
        </div>
      )}

      {/* Roster */}
      <div className="rounded-lg border border-border-soft bg-bg-elev overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-[13px]">
            <thead>
              <tr className="bg-bg-elev-2">
                <Th label="Person" k="name" sort={sort} dir={dir} onSort={toggleSort} />
                <th className="text-left px-4 py-2.5 border-b border-border-soft w-[150px]">
                  <span className="text-[10px] uppercase tracking-wider text-subtle font-medium">
                    Next Steps Pathway
                  </span>
                </th>
                <Th label="Email opened" k="email" sort={sort} dir={dir} onSort={toggleSort} width="w-[130px]" />
                <th
                  className="text-left px-4 py-2.5 border-b border-border-soft w-[260px]"
                  title="The other adults in their household, and when PCO last saw each"
                >
                  <span className="text-[10px] uppercase tracking-wider text-subtle font-medium">
                    Household
                  </span>
                </th>
                <Th
                  label="Last voted"
                  k="voted"
                  sort={sort}
                  dir={dir}
                  onSort={toggleSort}
                  width="w-[110px]"
                  title="The most recent congregational meeting they voted in. PCO records nothing for somebody who did not vote, so a blank means no record of them ever voting."
                />
                <Th label="Last activity" k="days" sort={sort} dir={dir} onSort={toggleSort} width="w-[140px]" />
                <Th label="PCO Alerts" k="flags" sort={sort} dir={dir} onSort={toggleSort} width="w-[210px]" />
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-sm text-muted">
                    Nothing matches — which is good news, not an empty page.
                  </td>
                </tr>
              ) : (
                visible.map((r) => <Row key={r.pcoId} r={r} />)
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 bg-bg-elev-2 border-t border-border-soft text-xs text-subtle">
          Click any column header to sort · click it again to reverse
        </div>
      </div>
    </div>
  );
}

/** What actually lights each lane. Written out because "Worship" sounds
 *  like Sunday attendance and is not — adults rarely check in, so the lane
 *  leans on event attendance and serving. Anyone reading a number off this
 *  page deserves to know what it counts before they act on it. */
function LaneLegend({ activityMonths }: { activityMonths: number }) {
  const rows: { k: LaneKey; what: string }[] = [
    {
      k: "w",
      what:
        "Attended a group meeting or event that was marked attended, or was scheduled (and did not decline) on a service plan.",
    },
    {
      k: "s",
      what:
        "Currently on a serving team roster in PCO Services. Archived teams do not count; team types you excluded in Filters do not either.",
    },
    {
      k: "c",
      what:
        "Currently a member of a group that is still running. A membership in an archived group is history, not community.",
    },
    { k: "g", what: "Has a gift on record in the PushPay import." },
    {
      k: "o",
      what:
        "Holds a Services tag, is on a team, or is in a group that you marked as outreach in Filters. Nothing else infers it.",
    },
  ];
  return (
    <div>
      <h2 className="text-[11px] uppercase tracking-wider text-subtle font-medium mb-3">
        What lights up each lane
      </h2>
      <dl className="space-y-2.5">
        {rows.map((r) => (
          <div key={r.k} className="flex gap-3 items-baseline">
            <dt className="shrink-0 flex items-center gap-2 w-[112px]">
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded bg-accent text-[var(--accent-fg)] text-[9px] font-bold flex items-center justify-center"
              >
                {r.k.toUpperCase()}
              </span>
              <span className="text-[13px] font-medium">{LANE_LABELS[r.k]}</span>
            </dt>
            <dd className="text-[13px] text-muted leading-relaxed">{r.what}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-subtle mt-4 pt-3 border-t border-border-soft leading-relaxed">
        All five look back over your activity window of{" "}
        <strong className="text-muted">{activityMonths} months</strong>, set in{" "}
        <a href="/pco" className="text-accent hover:underline">
          Sync settings
        </a>
        . <strong className="text-muted">Last activity</strong> is the most
        recent of: group or event attendance, serving on a plan, a check-in, a
        form submission, a gift, or an edit to the PCO record itself.
      </p>
      <p className="text-xs text-subtle mt-2 leading-relaxed">
        Two caveats worth holding onto. Adults rarely check themselves in, so
        Worship under-counts Sunday attendance badly — it is not a headcount.
        And the gift history currently loaded only covers 2026, so Give cannot
        yet tell a lapsed giver from a new one.
      </p>
    </div>
  );
}

function Row({ r }: { r: AuditPersonRow }) {
  const lapsed = classOf(r.connection) === "unknown";
  return (
    <tr className="border-b border-border-softer hover:bg-bg-elev-2/50">
      <td className="px-4 py-2">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="w-6 h-6 shrink-0 rounded-full bg-bg-elev-2 border border-border-soft text-[9px] font-semibold flex items-center justify-center text-muted"
          >
            {r.initials}
          </span>
          <a
            href={`/people/${r.pcoId}`}
            className="font-medium text-accent hover:underline truncate"
          >
            {r.fullName}
          </a>
        </div>
      </td>
      <td className="px-4 py-2">
        <div className="flex gap-1" role="img" aria-label={laneSummary(r)}>
          <LaneTiles keys={LANE_KEYS.filter((k) => r.lanes[k]).join("")} size={20} />
        </div>
      </td>
      <td
        className="px-4 py-2 whitespace-nowrap tnum text-muted"
        title={
          !r.inEmailList
            ? "No Constant Contact record — they have never been sent one"
            : r.lastEmailAt
              ? `Last opened ${r.lastEmailAt.slice(0, 10)}`
              : "On the list, but has never opened one"
        }
      >
        {!r.inEmailList ? (
          <span className="text-subtle italic">not on the list</span>
        ) : r.emailDaysSince === null ? (
          "never"
        ) : (
          `${agoLabel(r.emailDaysSince)}${r.emailDaysSince === 0 ? "" : " ago"}`
        )}
      </td>
      <td className="px-4 py-2 text-xs">
        {r.household.length ? (
          <div className="space-y-0.5">
            {r.household.map((h) => (
              <div key={h.pcoId} className="leading-snug">
                <a href={`/people/${h.pcoId}`} className="text-fg hover:text-accent">
                  {h.name}
                </a>
                <span className="text-subtle"> · {seen(h.daysSince)}</span>
              </div>
            ))}
          </div>
        ) : (
          <span className="text-subtle">—</span>
        )}
      </td>
      <td
        className="px-4 py-2 whitespace-nowrap tnum text-muted"
        title={
          r.lastVotedYear === null
            ? "No record of them voting in any congregational meeting"
            : `Voted in ${r.votesCast} meeting${r.votesCast === 1 ? "" : "s"}; most recently ${r.lastVotedYear}`
        }
      >
        {r.lastVotedYear === null ? (
          <span className="text-subtle">never</span>
        ) : (
          <>
            {r.lastVotedYear}
            {r.votesCast > 1 && (
              <span className="text-subtle text-xs"> ×{r.votesCast}</span>
            )}
          </>
        )}
      </td>
      <td
        className={`px-4 py-2 whitespace-nowrap tnum ${
          lapsed ? "text-warn-soft-fg font-medium" : "text-muted"
        }`}
      >
        {agoLabel(r.daysSince)}
      </td>
      <td className="px-4 py-2 text-xs">
        {r.flags.length ? (
          <span className="inline-flex items-center gap-1.5 text-subtle">
            <span className="truncate">
              {r.flags.map(flagText(r)).join(" · ")}
            </span>
            <a
              href={`${PCO_PERSON}${r.pcoId}`}
              target="_blank"
              rel="noreferrer"
              title="Open in Planning Center"
              aria-label={`Open ${r.fullName} in Planning Center`}
              className="text-accent hover:underline inline-flex shrink-0"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
              </svg>
            </a>
          </span>
        ) : (
          <span className="text-subtle">—</span>
        )}
      </td>
    </tr>
  );
}

/** Lane identity is the LETTER, never the colour: five hues cannot be made
 *  safe for red-green colourblindness, and blue-vs-purple is its own trap.
 *  Filled vs dashed carries "in the lane" without depending on hue at all. */
function LaneTiles({ keys, size }: { keys: string; size: number }) {
  return (
    <>
      {LANE_KEYS.map((k) => {
        const on = keys.includes(k);
        return (
          <span
            key={k}
            title={`${LANE_LABELS[k]}: ${on ? "yes" : "no"}`}
            style={{ width: size, height: size, fontSize: size <= 16 ? 8 : 9 }}
            className={`rounded font-bold flex items-center justify-center shrink-0 border ${
              on
                ? "bg-accent text-[var(--accent-fg)] border-accent"
                : "border-dashed border-border-soft text-subtle"
            }`}
          >
            {k.toUpperCase()}
          </span>
        );
      })}
    </>
  );
}

function Th({
  label,
  k,
  sort,
  dir,
  onSort,
  width = "",
  title,
}: {
  label: string;
  k: SortKey;
  sort: SortKey;
  dir: "asc" | "desc";
  onSort: (k: SortKey) => void;
  width?: string;
  title?: string;
}) {
  const on = sort === k;
  return (
    <th
      className={`text-left px-4 py-2.5 border-b border-border-soft ${width}`}
      aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : "none"}
      title={title}
    >
      <button
        type="button"
        onClick={() => onSort(k)}
        className={`inline-flex items-center gap-1 text-[10px] uppercase tracking-wider font-medium ${
          on ? "text-fg font-semibold" : "text-subtle hover:text-fg"
        }`}
      >
        {label}
        <span className={on ? "text-accent" : "opacity-0"} aria-hidden="true">
          {on && dir === "asc" ? "▲" : "▼"}
        </span>
      </button>
    </th>
  );
}

/** A toggle for one of the two reference panels. Reads as pressed while
 *  its panel is open, so it is obvious which button opened the block. */
function PanelButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={active}
      className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] transition-colors ${
        active
          ? "border-accent bg-accent-soft-bg text-accent font-medium"
          : "border-border-soft bg-bg text-accent hover:bg-bg-elev-2"
      }`}
    >
      {label}
      <span className="text-subtle text-xs" aria-hidden="true">
        {active ? "\u25B4" : "\u25BE"}
      </span>
    </button>
  );
}

/** Per-lane totals and every combination that occurs. Laid out in two
 *  columns because as a single list it ran past the fold on a laptop. */
function ByLanePanel({
  audit,
  comboSort,
  setComboSort,
  sortedCombos,
  lanes,
  onToggleLane,
  onPickCombo,
}: {
  audit: MembershipAudit;
  comboSort: "count" | "lanes";
  setComboSort: (v: "count" | "lanes") => void;
  sortedCombos: { key: string; count: number }[];
  lanes: Set<LaneKey>;
  onToggleLane: (k: LaneKey) => void;
  onPickCombo: (key: string) => void;
}) {
  const widest = Math.max(1, ...Object.values(audit.laneTotals));
  const commonest = Math.max(1, ...sortedCombos.map((c) => c.count));
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-x-10 gap-y-4">
      <div>
        <div className="text-[10px] uppercase tracking-wider text-subtle mb-2.5">
          Members in each lane
        </div>
        <div className="flex flex-col gap-1.5">
          {LANE_KEYS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => onToggleLane(k)}
              aria-pressed={lanes.has(k)}
              className={`flex items-center gap-2.5 w-full text-left rounded px-1 py-0.5 hover:bg-bg-elev-2 ${
                lanes.has(k) ? "text-accent font-medium" : ""
              }`}
            >
              <span className="text-xs w-[72px] shrink-0 text-muted">
                {LANE_LABELS[k]}
              </span>
              <span
                className="h-2.5 rounded-full shrink-0 bg-accent"
                style={{
                  width: `${Math.max(6, (audit.laneTotals[k] / widest) * 120)}px`,
                }}
              />
              <span className="text-xs font-semibold tnum">
                {audit.laneTotals[k].toLocaleString()}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="min-w-0">
        <div className="flex items-baseline justify-between gap-3 mb-2">
          <span className="text-[10px] uppercase tracking-wider text-subtle">
            Combinations that occur ({audit.combos.length})
          </span>
          <span className="flex items-center gap-1 text-[11px]">
            <button
              type="button"
              onClick={() => setComboSort("count")}
              className={
                comboSort === "count"
                  ? "text-accent font-semibold"
                  : "text-subtle hover:text-fg"
              }
            >
              by number
            </button>
            <span className="text-subtle">·</span>
            <button
              type="button"
              onClick={() => setComboSort("lanes")}
              className={
                comboSort === "lanes"
                  ? "text-accent font-semibold"
                  : "text-subtle hover:text-fg"
              }
            >
              by lane
            </button>
          </span>
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-0.5 max-h-[260px] overflow-y-auto">
          {sortedCombos.map((c) => (
            <button
              key={c.key || "none"}
              type="button"
              onClick={() => onPickCombo(c.key)}
              className="flex items-center gap-2.5 w-full text-left rounded px-1 py-1 hover:bg-bg-elev-2"
            >
              <span className="flex gap-1 shrink-0" aria-hidden="true">
                <LaneTiles keys={c.key} size={15} />
              </span>
              <span
                className={`text-xs flex-1 min-w-0 truncate ${
                  c.key === "" ? "text-warn-soft-fg font-medium" : "text-muted"
                }`}
              >
                {c.key === ""
                  ? "No lane at all"
                  : [...c.key].map((k) => LANE_LABELS[k as LaneKey]).join(" + ")}
              </span>
              <span
                className="h-1.5 rounded-full shrink-0"
                style={{
                  width: `${Math.max(6, (c.count / commonest) * 56)}px`,
                  background:
                    c.key === "" ? "var(--warn-soft-fg)" : "var(--accent)",
                }}
              />
              <span className="text-xs font-semibold tnum w-[40px] text-right">
                {c.count.toLocaleString()}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The warnings filter. Styled apart from the other dropdowns because it
 *  is a different kind of question — records to fix in PCO, not people to
 *  pastor — and it keeps the amber it had as a button. */
function WarningsDropdown({
  open,
  setOpen,
  totals,
  selected,
  onToggle,
  anyTotal,
}: {
  open: boolean;
  setOpen: (v: string | null) => void;
  totals: Record<string, number>;
  selected: Set<string>;
  onToggle: (f: string) => void;
  anyTotal: number;
}) {
  const present = FLAG_TYPES.filter((f) => (totals[f] ?? 0) > 0);
  const isSet = selected.size > 0;
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen(open ? null : "warnings")}
        aria-expanded={open}
        className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] border transition-colors ${
          isSet
            ? "bg-warn-soft-fg text-bg border-warn-soft-fg font-semibold"
            : "bg-bg border-warn-soft-fg/40 text-warn-soft-fg hover:bg-warn-soft-bg/30"
        }`}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M12 9v4M12 17v.01" />
          <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
        </svg>
        Worth a look
        <span className="tnum font-semibold">
          {isSet ? selected.size : anyTotal}
        </span>
        <span className="text-xs opacity-70">▾</span>
      </button>
      {open && (
        <div className="absolute right-0 top-[calc(100%+6px)] z-30 min-w-[250px] rounded-lg border border-border-soft bg-bg-elev p-1.5 shadow-xl">
          {present.length === 0 ? (
            <div className="px-2 py-3 text-xs text-muted text-center">
              No records need cleaning.
            </div>
          ) : (
            present.map((f) => (
              <label
                key={f}
                className="flex items-center gap-2.5 px-2 py-1.5 rounded cursor-pointer hover:bg-bg-elev-2"
              >
                <input
                  type="checkbox"
                  checked={selected.has(f)}
                  onChange={() => onToggle(f)}
                  className="accent-[var(--accent)] w-3.5 h-3.5"
                />
                <span className="text-[13px] flex-1">{f}</span>
                <span className="text-[11px] text-subtle tnum">
                  {(totals[f] ?? 0).toLocaleString()}
                </span>
              </label>
            ))
          )}
        </div>
      )}
    </div>
  );
}

type PrintSort = "last" | "first" | "activity";

const PRINT_SORTS: { id: PrintSort; label: string; hint: string }[] = [
  { id: "last", label: "Last name", hint: "Smith, Mary — A to Z by surname" },
  { id: "first", label: "First name", hint: "Mary Smith — A to Z by first name" },
  { id: "activity", label: "Last activity", hint: "Longest silence first, never-active at the top" },
];


/** Every column the worksheet can carry, in the order the picker offers
 *  them. `cell` is what one person prints in that column.
 *
 *  The sheet used to be five fixed columns, which meant anything else on
 *  the screen had to be remembered or looked up again at the desk. These
 *  are the same facts the table shows, plus the two that only make sense
 *  on paper: a box to tick and a blank to write in.
 */
const PRINT_COLUMNS: Array<{
  id: string;
  label: string;
  hint: string;
  /** Printed width. Person carries one too: when it was the column that
   *  took the leftover space, a ten-column sheet left it about an inch
   *  and every name wrapped to three lines. */
  width: string;
  align?: "left" | "right" | "center";
  kind?: "box";
  aside?: boolean;
  cell: (r: AuditPersonRow, nameFor: (r: AuditPersonRow) => string) => string;
}> = [
  { id: "name", label: "Person", hint: "Their name, in the sheet's own order", width: "1.9in", cell: (r, nameFor) => nameFor(r) },
  { id: "since", label: "Member since", hint: "PCO's Original Membership Date", width: "0.85in", cell: (r) => usDate(r.memberSince) },
  { id: "lanes", label: "Next Steps Pathway", hint: "Worship, Serve, Community, Give, Outreach", width: "1in", cell: (r) => LANE_KEYS.filter((k) => r.lanes[k]).map((k) => k.toUpperCase()).join(" ") || "—" },
  { id: "activity", label: "Last activity", hint: "How long since PCO saw them", width: "0.9in", cell: (r) => agoLabel(r.daysSince) },
  // Three outcomes, not two. Somebody we have never emailed is a
  // different problem from somebody who ignores every one, and a blank
  // said both.
  { id: "email", label: "Email opened", hint: "Never sent one, never opened, or when", width: "1.05in", cell: (r) => (!r.inEmailList ? "not on the list" : r.emailDaysSince === null ? "never opened" : agoLabel(r.emailDaysSince)) },
  { id: "voted", label: "Last voted", hint: "The last congregational meeting they voted in", width: "0.65in", cell: (r) => (r.lastVotedYear === null ? "never" : String(r.lastVotedYear)) },
  { id: "household", label: "Household", hint: "The other adults, and when each was last seen", width: "1.9in", cell: (r) => householdNote(r) },
  { id: "flags", label: "PCO Alerts", hint: "The warnings the row carries", width: "1.4in", cell: (r) => r.flags.map(flagText(r)).join("; ") },
  { id: "connection", label: "Connection", hint: "Shepherded, Known, Unknown", width: "0.9in", cell: (r) => CLASS_LABEL[classOf(r.connection)] },
  { id: "notes", label: "Notes", hint: "Blank, for a pen", width: "1.8in", cell: () => "" },
  // Two boxes rather than one. A single "Remove" column can only record a
  // decision to act: a row left blank means "still here", "not sure" or
  // "never got to them", and at the desk those are not the same thing.
  // Ticking one of two says the person was actually considered.
  { id: "here", label: "Here", hint: "Tick: still with us", width: "0.5in", align: "center", kind: "box", cell: () => "" },
  { id: "gone", label: "Gone", hint: "Tick: should come off the roster", width: "0.5in", align: "center", kind: "box", cell: () => "" },
];

/** "11/30/26" — the sheet is read by people who write dates that way,
 *  and the stored value is ISO. */
function usDate(iso: string | null): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[2]}/${m[3]}/${m[1].slice(2)}` : iso;
}

/** Which column gives up its fixed width to fill the page, best first.
 *  Person is not on the list: it only flexes when none of these is on the
 *  sheet, and then there is room to spare anyway. */
const FLEX_ORDER = ["notes", "household", "flags"];

/** What the sheet carried before it could be chosen — so somebody who
 *  never opens the picker gets the worksheet they had. */
const DEFAULT_PRINT_COLUMNS = [
  "name",
  "since",
  "lanes",
  "activity",
  "email",
  "voted",
  "household",
  // PCO Alerts is off by default: it is the widest text column after
  // Household and the sheet needs the room more than it needs the
  // warnings, which are on the screen anyway. Still one tick away.
  "here",
  "gone",
];

/** Print the roster as a worksheet. One button, three orders: the order is
 *  the only thing that changes how the sheet is worked — by surname to
 *  match a directory, by first name to match how people are known, by
 *  silence to start with whoever is most likely to come off. */
function PrintMenu({
  open,
  setOpen,
  disabled,
  count,
  onPrint,
  picked,
  setPicked,
  landscape,
  setLandscape,
}: {
  open: boolean;
  setOpen: (v: string | null) => void;
  disabled: boolean;
  count: number;
  onPrint: (by: PrintSort) => void;
  /** Column ids, in print order. Order is the list's order. */
  picked: string[];
  setPicked: (ids: string[]) => void;
  landscape: boolean;
  setLandscape: (v: boolean) => void;
}) {
  const drag = useRef<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const chosen = picked
    .map((id) => PRINT_COLUMNS.find((c) => c.id === id))
    .filter((c): c is (typeof PRINT_COLUMNS)[number] => !!c);
  const rest = PRINT_COLUMNS.filter((c) => !picked.includes(c.id));

  /** Drop `drag` before `id`, or at the end when id is null. */
  function dropOn(id: string | null) {
    const from = drag.current;
    drag.current = null;
    setOver(null);
    if (!from) return;
    const next = picked.filter((p) => p !== from);
    const at = id === null ? next.length : next.indexOf(id);
    next.splice(at < 0 ? next.length : at, 0, from);
    setPicked(next);
  }

  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen(open ? null : "print")}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-2 rounded-md border border-border-soft bg-bg px-3 py-1.5 text-[13px] hover:bg-bg-elev-2 disabled:opacity-50"
        title="A printable worksheet of the rows showing now — choose its columns and their order"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-2M6 14h12v7H6z" />
        </svg>
        Print
        <span className="text-xs opacity-70">▾</span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+6px)] z-30 w-[330px] rounded-lg border border-border-soft bg-bg-elev p-1.5 shadow-xl"
        >
          <div className="px-2 pt-1 pb-1.5 text-[10px] uppercase tracking-wider text-subtle">
            Columns — drag to reorder
          </div>
          <ul className="px-1 space-y-0.5 max-h-[220px] overflow-y-auto">
            {chosen.map((c) => (
              <li
                key={c.id}
                draggable
                onDragStart={() => {
                  drag.current = c.id;
                }}
                onDragOver={(e) => {
                  if (!drag.current) return;
                  e.preventDefault();
                  setOver(c.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  dropOn(c.id);
                }}
                className={`flex items-center gap-2 rounded px-1.5 py-1 cursor-grab active:cursor-grabbing ${
                  over === c.id ? "ring-1 ring-accent" : "hover:bg-bg-elev-2"
                }`}
              >
                <span className="text-subtle select-none" aria-hidden="true">
                  ⠿
                </span>
                <input
                  type="checkbox"
                  checked
                  onChange={() => setPicked(picked.filter((p) => p !== c.id))}
                  aria-label={`Leave ${c.label} off the sheet`}
                  className="accent-[var(--accent)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="text-[13px] block truncate">{c.label}</span>
                  <span className="text-[10px] text-subtle block truncate">
                    {c.hint}
                  </span>
                </span>
              </li>
            ))}
            {/* The tail, so something can be dragged past the last row. */}
            <li
              onDragOver={(e) => {
                if (drag.current) {
                  e.preventDefault();
                  setOver("__end");
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                dropOn(null);
              }}
              className={`h-2 rounded ${over === "__end" ? "ring-1 ring-accent" : ""}`}
            />
          </ul>

          {rest.length > 0 && (
            <>
              <div className="px-2 pt-2 pb-1 text-[10px] uppercase tracking-wider text-subtle">
                Not on the sheet
              </div>
              <ul className="px-1 space-y-0.5 max-h-[150px] overflow-y-auto">
                {rest.map((c) => (
                  <li key={c.id}>
                    <label className="flex items-center gap-2 rounded px-1.5 py-1 hover:bg-bg-elev-2 cursor-pointer">
                      <span className="w-[9px]" aria-hidden="true" />
                      <input
                        type="checkbox"
                        checked={false}
                        onChange={() => setPicked([...picked, c.id])}
                        aria-label={`Add ${c.label} to the sheet`}
                        className="accent-[var(--accent)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="text-[13px] block truncate text-muted">
                          {c.label}
                        </span>
                        <span className="text-[10px] text-subtle block truncate">
                          {c.hint}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="px-2 pt-2 pb-1.5 border-t border-border-soft mt-1.5">
            <div className="text-[10px] uppercase tracking-wider text-subtle mb-1">
              Paper
            </div>
            <div className="flex gap-1">
              {[
                { on: false, label: "Portrait" },
                { on: true, label: "Landscape" },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  onClick={() => setLandscape(o.on)}
                  aria-pressed={landscape === o.on}
                  className={`flex-1 rounded border px-2 py-1 text-[12px] cursor-pointer ${
                    landscape === o.on
                      ? "border-accent bg-accent-soft-bg/40 text-fg font-medium"
                      : "border-border-soft text-muted hover:text-fg"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="px-2 pt-1 pb-1 text-[10px] uppercase tracking-wider text-subtle">
            {count.toLocaleString()} {count === 1 ? "member" : "members"}, sorted by
          </div>
          {PRINT_SORTS.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitem"
              disabled={picked.length === 0}
              onClick={() => {
                setOpen(null);
                onPrint(o.id);
              }}
              className="w-full text-left rounded px-2 py-1.5 hover:bg-bg-elev-2 disabled:opacity-40"
            >
              <div className="text-[13px] font-medium">{o.label}</div>
              <div className="text-[11px] text-subtle leading-snug">{o.hint}</div>
            </button>
          ))}
          {picked.length === 0 && (
            <p className="px-2 pb-1 text-[11px] text-warn-soft-fg">
              Tick at least one column.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** The worksheet itself. The rows showing now — filters apply, the
 *  screen's sort does not, since the sheet asks for its own. */
function printRoster(
  rows: AuditPersonRow[],
  by: PrintSort,
  membershipType: string,
  readout: string,
  columnIds: string[],
  landscape: boolean,
) {
  const key = (s: string | null) => (s ?? "").toLocaleLowerCase();
  const byName = (a: AuditPersonRow, b: AuditPersonRow, firstFirst: boolean) => {
    const [a1, a2] = firstFirst ? [a.firstName, a.lastName] : [a.lastName, a.firstName];
    const [b1, b2] = firstFirst ? [b.firstName, b.lastName] : [b.lastName, b.firstName];
    // Nameless records sink to the bottom rather than leading the sheet.
    if (!a1 !== !b1) return a1 ? -1 : 1;
    return key(a1).localeCompare(key(b1)) || key(a2).localeCompare(key(b2));
  };
  const sorted = rows.slice().sort((a, b) => {
    if (by === "activity") {
      const ad = a.daysSince ?? Number.MAX_SAFE_INTEGER;
      const bd = b.daysSince ?? Number.MAX_SAFE_INTEGER;
      return bd - ad || byName(a, b, false);
    }
    return byName(a, b, by === "first");
  });

  const nameFor = (r: AuditPersonRow) =>
    by === "last" && r.lastName && r.firstName ? `${r.lastName}, ${r.firstName}` : r.fullName;
  const label = PRINT_SORTS.find((s) => s.id === by)?.label.toLowerCase() ?? by;
  const cols = columnIds
    .map((id) => PRINT_COLUMNS.find((c) => c.id === id))
    .filter((c): c is (typeof PRINT_COLUMNS)[number] => !!c);
  if (cols.length === 0) return;

  // One column gives up its width so the table fills the page. Never
  // Person: when it took the slack, ten columns left it an inch and every
  // name wrapped. A text column that can absorb it goes first; failing
  // that the widest non-box column, and failing that nothing flexes.
  let flex = FLEX_ORDER.map((id) => cols.findIndex((c) => c.id === id)).find(
    (i) => i >= 0,
  );
  if (flex === undefined) {
    const widest = cols.reduce(
      (best, c, i) =>
        c.kind !== "box" && parseFloat(c.width) > parseFloat(cols[best].width)
          ? i
          : best,
      0,
    );
    flex = cols[widest].kind === "box" ? -1 : widest;
  }

  // Letter portrait leaves 7.5in between the margins; landscape 10in.
  // Turn the page once the fixed columns no longer fit rather than
  // letting the browser crush them all.
  const widthOf = (c: (typeof PRINT_COLUMNS)[number]) => parseFloat(c.width);
  const usable = landscape ? 10 : 7.5;

  // Every column ticked still overruns landscape. Rather than hand the
  // browser an impossible table and watch it squeeze the first column to
  // one word a line, scale the text columns down together: the boxes keep
  // their size, and the flex column keeps a usable minimum.
  const boxes = cols.filter((c) => c.kind === "box").reduce((s, c) => s + widthOf(c), 0);
  const MIN_FLEX = 0.8;
  const budget = usable - boxes - (flex >= 0 ? MIN_FLEX : 0);
  const textFixed = cols.reduce(
    (sum, c, i) => (i === flex || c.kind === "box" ? sum : sum + widthOf(c)),
    0,
  );
  const scale = textFixed > budget && textFixed > 0 ? budget / textFixed : 1;
  const printed = (c: (typeof PRINT_COLUMNS)[number]) =>
    c.kind === "box" ? c.width : `${(widthOf(c) * scale).toFixed(2)}in`;

  printDocument({
    title: "Membership Audit",
    meta: [
      ...(readout !== "everything" ? [`Last activity: ${readout}`] : []),
      `Sorted by ${label}`,
    ],
    columns: cols.map((c, i) => ({
      label: c.label,
      ...(i === flex ? {} : { width: printed(c) }),
      ...(c.align ? { align: c.align } : {}),
      ...(c.kind ? { kind: c.kind } : {}),
      ...(c.aside ? { aside: true } : {}),
    })),
    sections: [
      {
        rows: sorted.map((r) => ({
          cells: cols.map((c) => c.cell(r, nameFor)),
        })),
      },
    ],
    roomy: true,
    landscape,
    uniformCells: true,
  });
}

/** A flag as the row shows it: a duplicate says of whom. */
function flagText(r: AuditPersonRow) {
  return (f: string) => {
    if (f === "Possible duplicate" && r.duplicateOf.length)
      return `Duplicate of ${r.duplicateOf.map((d) => d.name).join(", ")}`;
    return f;
  };
}

/** "seen 3 months ago" — when PCO last saw a housemate. */
function seen(days: number | null): string {
  if (days === null) return "nothing in PCO";
  return days === 0 ? "seen today" : `seen ${agoLabel(days)} ago`;
}

/** What the printout's Notes column starts with: the other adults in the
 *  household and when each was last seen, so a quiet name is not crossed
 *  off without seeing that the household is here. */
function householdNote(r: AuditPersonRow): string {
  return r.household.map((h) => `${h.name}: ${seen(h.daysSince)}`).join("; ");
}

/** Which activity bucket a row falls in. One place, so the dropdown counts
 *  and the filter can never disagree. */
function bucketOf(days: number | null): string {
  if (days === null) return NEVER_BUCKET;
  for (const b of ACTIVITY_BUCKETS) {
    if (days >= b.minDays && (b.maxDays === null || days < b.maxDays)) return b.id;
  }
  return ACTIVITY_BUCKETS[ACTIVITY_BUCKETS.length - 1].id;
}

/** Households: the most recent activity of anyone else in it. Somebody
 *  seen last week makes the household recent, however quiet the rest. */
const NO_HOUSEHOLD = "none";

function householdBucket(r: AuditPersonRow): string {
  if (r.household.length === 0) return NO_HOUSEHOLD;
  const seen = r.household
    .map((h) => h.daysSince)
    .filter((d): d is number => d !== null);
  return bucketOf(seen.length ? Math.min(...seen) : null);
}

function labelForHouseholdBucket(id: string): string {
  if (id === NO_HOUSEHOLD) return "No other adults";
  if (id === NEVER_BUCKET) return "Nothing in PCO";
  return labelForBucket(id);
}

function labelForBucket(id: string): string {
  if (id === NEVER_BUCKET) return "Never active";
  return ACTIVITY_BUCKETS.find((b) => b.id === id)?.label ?? id;
}

/** Export exactly what is on screen, filters and sort order included —
 *  the point of the button is to hand someone the list you are looking at,
 *  not the whole roster again. */
function exportRows(rows: AuditPersonRow[], membershipType: string) {
  const header = [
    "Name",
    ...LANE_KEYS.map((k) => LANE_LABELS[k]),
    "Lanes active",
    "Last activity",
    "Email opened",
    "Connection",
    "Worth a look",
    "Household",
    "PCO link",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.fullName,
        ...LANE_KEYS.map((k) => (r.lanes[k] ? "yes" : "")),
        String(r.laneCount),
        agoLabel(r.daysSince),
        agoLabel(r.emailDaysSince),
        CLASS_LABEL[classOf(r.connection)],
        r.flags.map(flagText(r)).join("; "),
        householdNote(r),
        `${PCO_PERSON}${r.pcoId}`,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = `membership-audit-${membershipType.toLowerCase().replace(/\s+/g, "-")}-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(href);
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** "In no lane", "1 lane", "2 lanes"… Spelled out in the key rather than
 *  left to a tooltip, because the narrow bands cannot carry a label. */
function bandName(i: number): string {
  if (i === 0) return "In no lane";
  return `${i} lane${i === 1 ? "" : "s"}`;
}

function laneSummary(r: AuditPersonRow): string {
  const names = LANE_KEYS.filter((k) => r.lanes[k]).map((k) => LANE_LABELS[k]);
  return names.length ? `In ${names.join(", ")}` : "In no lane";
}

function toggled<T>(set: Set<T>, v: T): Set<T> {
  const next = new Set(set);
  if (next.has(v)) next.delete(v);
  else next.add(v);
  return next;
}

function phraseBands(bands: Set<number>): string {
  const vs = [...bands].sort((a, b) => a - b);
  if (vs.length === 1) {
    return vs[0] === 0 ? "no lane" : `${vs[0]} lane${vs[0] === 1 ? "" : "s"}`;
  }
  const named = vs.map((v) => (v === 0 ? "no lane" : String(v)));
  const last = named.pop();
  return `${named.join(", ")} or ${last} lanes`;
}

/** Turnout buckets. Counted in MEETINGS back from the most recent one
 *  anybody voted in, not in calendar years: the meetings are roughly
 *  annual but the one-off votes are not, and counting by year would skip
 *  them. "Never" is the whole point of the column — PCO stores nothing
 *  for somebody who did not vote, so there is no row to find and absence
 *  is the answer. */
const VOTE_BUCKETS = ["latest", "recent", "lapsed", "never"] as const;

function labelForVoted(id: string): string {
  switch (id) {
    case "latest":
      return "Voted at the last meeting";
    case "recent":
      return "Voted in the last 3 meetings";
    case "lapsed":
      return "Voted, but not lately";
    default:
      return "Never voted";
  }
}

function matchesVoted(
  r: AuditPersonRow,
  id: string,
  latest: number | null,
): boolean {
  if (id === "never") return r.lastVotedYear === null;
  if (r.lastVotedYear === null || latest === null) return false;
  if (id === "latest") return r.lastVotedYear === latest;
  if (id === "recent") return r.lastVotedYear >= latest - 2;
  return r.lastVotedYear < latest - 2;
}
