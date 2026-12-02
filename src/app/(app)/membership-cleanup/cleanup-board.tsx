"use client";

import { useMemo, useState, useTransition } from "react";
import { Card, Pill } from "@/components/ui";
import {
  exportEmailsAction,
  pushToConstantContactAction,
  uploadFeedbackAction,
  type CcPushResponse,
  type EmailExportResponse,
  type UploadResponse,
} from "./actions";
import type {
  ActiveFeedbackRow,
  CleanupRow,
  CleanupSummary,
  EmailScope,
  NonMemberFeedbackRow,
  UnmatchedFeedbackRow,
} from "@/lib/membership-cleanup";

// "unknown" here is the internal id — the column label shown in the UI
// is "NA" (neither Here nor Gone ticked on the sheet). Kept as a
// stable internal name so filter/sort state stays legible in code.
type Filter = "all" | "here" | "gone" | "unknown" | "mark" | "emeritus" | "conflicts";
type SortCol = "name" | "here" | "gone" | "unknown" | "mark" | "emeritus";
type SortDir = "asc" | "desc";
interface SortState { col: SortCol; dir: SortDir }

export function CleanupBoard({
  summary,
  isAdmin,
}: {
  summary: CleanupSummary;
  isAdmin: boolean;
}) {
  const [uploadPending, startUpload] = useTransition();
  const [uploadResponse, setUploadResponse] = useState<UploadResponse | null>(null);
  const [exportPending, startExport] = useTransition();
  const [exportResponse, setExportResponse] = useState<EmailExportResponse | null>(null);
  const [ccPending, startCc] = useTransition();
  const [ccResponse, setCcResponse] = useState<CcPushResponse | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortState>({ col: "name", dir: "asc" });

  function handleUpload(form: HTMLFormElement) {
    const data = new FormData(form);
    setUploadResponse(null);
    startUpload(async () => {
      const r = await uploadFeedbackAction(data);
      setUploadResponse(r);
      if (r.ok) form.reset();
    });
  }

  function downloadEmails(scope: EmailScope) {
    setExportResponse(null);
    startExport(async () => {
      const r = await exportEmailsAction(scope);
      setExportResponse(r);
      if (r.ok) {
        const blob = new Blob([r.csv], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `membership-${scope}-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    });
  }

  function pushToConstantContact(scope: EmailScope, count: number) {
    const ok = window.confirm(
      `Push ${count} ${scope === "all" ? "" : scope + " "}member${count === 1 ? "" : "s"} to Constant Contact as list "Shepherdly Test"?\n\n` +
        "The list is reused if it already exists; no contacts or lists " +
        "are deleted. You can delete the list from Constant Contact " +
        "when you're done reviewing.",
    );
    if (!ok) return;
    setCcResponse(null);
    startCc(async () => {
      const r = await pushToConstantContactAction(scope);
      setCcResponse(r);
    });
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = summary.rows.filter((r) => {
      if (filter === "here" && !r.isHere) return false;
      if (filter === "gone" && !r.isGone) return false;
      if (filter === "unknown" && !r.isUnknown) return false;
      if (filter === "mark" && !(r.staffMark && r.staffMark.length > 0)) return false;
      if (filter === "emeritus" && !r.isEmeritus) return false;
      if (filter === "conflicts" && !isConflictClient(r)) return false;
      if (q && !r.fullName.toLowerCase().includes(q)) return false;
      return true;
    });
    const sign = sort.dir === "asc" ? 1 : -1;
    const byName = (a: CleanupRow, b: CleanupRow) =>
      (a.lastName ?? "").localeCompare(b.lastName ?? "") ||
      (a.firstName ?? "").localeCompare(b.firstName ?? "");
    matched.sort((a, b) => {
      let cmp = 0;
      switch (sort.col) {
        case "name":
          cmp = byName(a, b);
          break;
        case "here":
          cmp = Number(a.isHere) - Number(b.isHere);
          break;
        case "gone":
          cmp = Number(a.isGone) - Number(b.isGone);
          break;
        case "unknown":
          cmp = Number(a.isUnknown) - Number(b.isUnknown);
          break;
        case "mark":
          cmp = (a.staffMark ?? "").localeCompare(b.staffMark ?? "");
          break;
        case "emeritus":
          cmp = Number(a.isEmeritus) - Number(b.isEmeritus);
          break;
      }
      // Stable tiebreak on surname so toggling the Here column doesn't
      // scramble within same-value groups.
      return cmp * sign || byName(a, b);
    });
    return matched;
  }, [summary.rows, filter, search, sort]);

  function toggleSort(col: SortCol) {
    setSort((s) =>
      s.col === col
        ? { col, dir: s.dir === "asc" ? "desc" : "asc" }
        : // Flags sort "yes first" on their first click by picking desc;
          // name sorts A→Z.
          { col, dir: col === "name" || col === "mark" ? "asc" : "desc" },
    );
  }

  // What scope the "Download emails" button downloads: whatever the
  // current filter points at, with "all" meaning the whole roster.
  const exportScope: EmailScope =
    filter === "here" || filter === "gone" || filter === "unknown" ||
    filter === "mark" || filter === "emeritus"
      ? filter
      : "all";
  const exportSize =
    filter === "here" ? summary.totals.here
    : filter === "gone" ? summary.totals.gone
    : filter === "unknown" ? summary.totals.unknown
    : filter === "mark" ? summary.totals.withMark
    : filter === "emeritus" ? summary.totals.emeritus
    : summary.totals.members;

  return (
    <div className="space-y-5">
      {isAdmin ? (
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Upload the printed sheet</h2>
          <p className="text-xs text-muted mt-1 max-w-2xl">
            CSV with four columns: Name (&ldquo;Last, First&rdquo;), Here, Gone,
            Handwritten Marks. Uploading replaces whatever&apos;s stored —
            the sheet is a snapshot, not a log.
          </p>
          <form
            className="mt-3 flex flex-wrap items-center gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              handleUpload(e.currentTarget);
            }}
          >
            <input
              type="file"
              name="file"
              accept=".csv,text/csv"
              required
              className="text-sm file:mr-3 file:px-3 file:py-1.5 file:rounded file:border file:border-border-soft file:bg-bg-elev-2 file:text-sm file:cursor-pointer"
            />
            <button
              type="submit"
              disabled={uploadPending}
              className="px-3 py-1.5 rounded bg-accent text-[var(--accent-fg)] text-sm font-medium disabled:opacity-50"
            >
              {uploadPending ? "Uploading…" : "Upload"}
            </button>
          </form>
          {uploadResponse ? <UploadFeedback response={uploadResponse} /> : null}
        </Card>
      ) : null}

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <StatCard label="Members" value={summary.totals.members} />
        <StatCard label="Here" value={summary.totals.here} tone="good" />
        <StatCard label="Gone" value={summary.totals.gone} tone="warn" />
        <StatCard label="NA" value={summary.totals.unknown} tone="muted" />
        <StatCard label="With staff mark" value={summary.totals.withMark} />
        <StatCard label="Emeritus" value={summary.totals.emeritus} tone="accent" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FilterChip current={filter} value="all" set={setFilter}>
          All <span className="text-subtle">· {summary.totals.members}</span>
        </FilterChip>
        <FilterChip current={filter} value="here" set={setFilter}>
          Here <span className="text-subtle">· {summary.totals.here}</span>
        </FilterChip>
        <FilterChip current={filter} value="gone" set={setFilter}>
          Gone <span className="text-subtle">· {summary.totals.gone}</span>
        </FilterChip>
        <FilterChip current={filter} value="unknown" set={setFilter}>
          NA <span className="text-subtle">· {summary.totals.unknown}</span>
        </FilterChip>
        <FilterChip current={filter} value="mark" set={setFilter}>
          Has mark{" "}
          <span className="text-subtle">· {summary.totals.withMark}</span>
        </FilterChip>
        <FilterChip current={filter} value="emeritus" set={setFilter}>
          Emeritus{" "}
          <span className="text-subtle">· {summary.totals.emeritus}</span>
        </FilterChip>
        <FilterChip current={filter} value="conflicts" set={setFilter}>
          Conflicts{" "}
          <span className="text-subtle">· {summary.totals.conflicts}</span>
        </FilterChip>
        <div className="flex-1 min-w-[180px]">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name…"
            className="w-full bg-transparent border border-border-soft rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
        </div>
        {isAdmin ? (
          <>
            <button
              type="button"
              onClick={() => downloadEmails(exportScope)}
              disabled={exportPending || exportSize === 0}
              className="text-xs px-3 py-1.5 rounded border border-border-soft hover:border-accent hover:text-accent disabled:opacity-50"
              title={
                exportSize === 0
                  ? "Nothing to export at this filter."
                  : `Download the ${exportSize} ${exportScope === "all" ? "" : exportScope + " "}member${exportSize === 1 ? "" : "s"} as a CSV of emails.`
              }
            >
              {exportPending ? "Fetching…" : `Download emails (${exportSize})`}
            </button>
            <button
              type="button"
              onClick={() => pushToConstantContact(exportScope, exportSize)}
              disabled={ccPending || exportSize === 0}
              className="text-xs px-3 py-1.5 rounded border border-border-soft hover:border-accent hover:text-accent disabled:opacity-50"
              title={
                exportSize === 0
                  ? "Nothing to push at this filter."
                  : `Create or reuse the Shepherdly Test list in Constant Contact and add the ${exportSize} current ${exportScope === "all" ? "" : exportScope + " "}member${exportSize === 1 ? "" : "s"}.`
              }
            >
              {ccPending
                ? "Pushing…"
                : `Push to Constant Contact test list (${exportSize})`}
            </button>
          </>
        ) : null}
      </div>

      {exportResponse ? <ExportFeedback response={exportResponse} /> : null}
      {ccResponse ? <CcPushFeedback response={ccResponse} /> : null}

      <Card className="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-bg-elev-2 text-xs text-muted">
            <tr>
              <SortHeader align="left" col="name" sort={sort} onClick={toggleSort}>Name</SortHeader>
              <SortHeader align="center" col="here" sort={sort} onClick={toggleSort}>Here</SortHeader>
              <SortHeader align="center" col="gone" sort={sort} onClick={toggleSort}>Gone</SortHeader>
              <SortHeader align="center" col="unknown" sort={sort} onClick={toggleSort}>NA</SortHeader>
              <SortHeader align="left" col="mark" sort={sort} onClick={toggleSort}>Staff mark</SortHeader>
              <SortHeader align="center" col="emeritus" sort={sort} onClick={toggleSort}>Emeritus</SortHeader>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-3 py-6 text-center text-muted text-sm"
                >
                  Nothing matches that filter.
                </td>
              </tr>
            ) : (
              filtered.map((r) => <Row key={r.pcoId} r={r} />)
            )}
          </tbody>
        </table>
      </Card>

      {summary.activeMember.length > 0 ? (
        <ActiveMemberSection rows={summary.activeMember} />
      ) : null}
      {summary.nonMember.length > 0 ? (
        <NonMemberSection rows={summary.nonMember} />
      ) : null}
      {summary.unmatched.length > 0 ? (
        <UnmatchedSection rows={summary.unmatched} />
      ) : null}

      <p className="text-xs text-subtle">
        {summary.totals.members.toLocaleString()} {summary.membershipType} rows ·
        audit from the snapshot
        {summary.refreshedAt
          ? ` refreshed ${new Date(summary.refreshedAt).toLocaleString()}`
          : " (never refreshed)"}
        {summary.latestUploadAt
          ? ` · sheet uploaded ${new Date(summary.latestUploadAt).toLocaleString()}`
          : " · no sheet uploaded yet"}
      </p>
    </div>
  );
}

function Row({ r }: { r: CleanupRow }) {
  const conflict = isConflictClient(r);
  return (
    <tr className="border-t border-border-softer">
      <td className="px-3 py-2">
        <div className="flex items-center gap-2">
          <a href={`/people/${r.pcoId}`} className="text-fg hover:underline">
            {r.fullName}
          </a>
          {conflict ? <Pill tone="bad">conflict</Pill> : null}
          {r.flags.length > 0 ? (
            <span
              className="text-[11px] text-subtle"
              title={r.flags.join(", ")}
            >
              · {r.flags.length} audit flag
              {r.flags.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
      </td>
      <td className="px-3 py-2 text-center">{r.isHere ? <Tick tone="good" /> : null}</td>
      <td className="px-3 py-2 text-center">{r.isGone ? <Tick tone="warn" /> : null}</td>
      <td className="px-3 py-2 text-center">
        {r.isUnknown ? <Tick tone="muted" /> : null}
      </td>
      <td className="px-3 py-2 text-muted">{r.staffMark ?? ""}</td>
      <td className="px-3 py-2 text-center">
        {r.isEmeritus ? <Tick tone="accent" /> : null}
      </td>
    </tr>
  );
}

function SortHeader({
  col,
  sort,
  onClick,
  align,
  children,
}: {
  col: SortCol;
  sort: SortState;
  onClick: (c: SortCol) => void;
  align: "left" | "center";
  children: React.ReactNode;
}) {
  const active = sort.col === col;
  const arrow = active ? (sort.dir === "asc" ? "↑" : "↓") : "";
  return (
    <th
      scope="col"
      className={`font-medium px-3 py-2 ${align === "center" ? "text-center" : "text-left"}`}
    >
      <button
        type="button"
        onClick={() => onClick(col)}
        className={`inline-flex items-center gap-1 hover:text-fg ${active ? "text-fg" : ""}`}
        aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      >
        {children}
        {arrow ? <span className="text-subtle">{arrow}</span> : null}
      </button>
    </th>
  );
}

function Tick({ tone }: { tone: "good" | "warn" | "muted" | "accent" }) {
  const color =
    tone === "good"
      ? "text-good-soft-fg"
      : tone === "warn"
        ? "text-warn-soft-fg"
        : tone === "accent"
          ? "text-accent-soft-fg"
          : "text-muted";
  return (
    <span className={`inline-block font-semibold ${color}`} aria-label="yes">
      ✓
    </span>
  );
}

function ActiveMemberSection({ rows }: { rows: ActiveFeedbackRow[] }) {
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">
        Marked on the sheet, now active again
      </h2>
      <p className="text-xs text-muted mt-0.5 max-w-2xl">
        Members who were on the printed inactive audit but have had
        activity in the past year since then, so they&apos;re off the
        audit now. Staff&apos;s mark is still shown here so the input
        doesn&apos;t go missing — but they don&apos;t need to be
        chased.
      </p>
      <ul className="mt-3 divide-y divide-border-softer text-sm">
        {rows.map((r) => (
          <li key={r.pcoId} className="py-2 flex items-center gap-3 flex-wrap">
            <a
              href={`/people/${r.pcoId}`}
              className="text-fg hover:underline flex-1 min-w-0"
            >
              {r.fullName}
            </a>
            {r.lastActivityAt ? (
              <span className="text-xs text-muted">
                last seen {new Date(r.lastActivityAt).toLocaleDateString()}
              </span>
            ) : null}
            <span>
              {r.staff.isHere ? (
                <Pill tone="good">Here</Pill>
              ) : r.staff.isGone ? (
                <Pill tone="warn">Gone</Pill>
              ) : (
                <span className="text-subtle text-xs">no mark</span>
              )}
            </span>
            {r.staff.note ? (
              <span className="text-xs text-muted">{r.staff.note}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function NonMemberSection({ rows }: { rows: NonMemberFeedbackRow[] }) {
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">
        Marked on the sheet but not a Member
      </h2>
      <p className="text-xs text-muted mt-0.5 max-w-2xl">
        Names on the printout that resolved to a PCO record whose
        membership type isn&apos;t &ldquo;Member&rdquo;. Often harmless (a
        former Member who stayed as Contributor), sometimes a hint that
        PCO&apos;s type on them is wrong.
      </p>
      <ul className="mt-3 divide-y divide-border-softer text-sm">
        {rows.map((r) => (
          <li key={r.pcoId} className="py-2 flex items-center gap-3">
            <a
              href={`/people/${r.pcoId}`}
              className="text-fg hover:underline flex-1"
            >
              {r.fullName}
            </a>
            <span className="text-xs text-muted">
              {r.membershipType ?? "no type"}
            </span>
            <span>
              {r.staff.isHere ? (
                <Pill tone="good">Here</Pill>
              ) : r.staff.isGone ? (
                <Pill tone="warn">Gone</Pill>
              ) : (
                <span className="text-subtle text-xs">no mark</span>
              )}
            </span>
            {r.staff.note ? (
              <span className="text-xs text-muted">{r.staff.note}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function UnmatchedSection({ rows }: { rows: UnmatchedFeedbackRow[] }) {
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">
        Names on the sheet with no PCO match
      </h2>
      <p className="text-xs text-muted mt-0.5 max-w-2xl">
        These rows couldn&apos;t resolve by last+first name. OCR glitch,
        two people in one cell on the sheet, or a name that&apos;s spelled
        differently in PCO. Fix the sheet or the PCO record and re-upload
        to see them in the main table.
      </p>
      <ul className="mt-3 flex flex-wrap gap-2 text-sm">
        {rows.map((r) => (
          <li
            key={r.name}
            className="inline-flex items-center gap-2 border border-border-soft rounded px-2 py-1"
          >
            <span className="text-fg">{r.name}</span>
            {r.staff.isHere ? <Pill tone="good">Here</Pill> : null}
            {r.staff.isGone ? <Pill tone="warn">Gone</Pill> : null}
            {r.staff.note ? (
              <span className="text-xs text-muted">· {r.staff.note}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function FilterChip({
  current,
  value,
  set,
  children,
}: {
  current: Filter;
  value: Filter;
  set: (v: Filter) => void;
  children: React.ReactNode;
}) {
  const on = current === value;
  return (
    <button
      type="button"
      onClick={() => set(value)}
      className={`text-xs px-2.5 py-1 rounded border transition ${
        on
          ? "bg-accent text-[var(--accent-fg)] border-transparent"
          : "border-border-soft hover:bg-bg-elev-2"
      }`}
    >
      {children}
    </button>
  );
}

function StatCard({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: number;
  tone?: "good" | "warn" | "bad" | "accent" | "muted";
  hint?: string;
}) {
  const color =
    tone === "good"
      ? "text-good-soft-fg"
      : tone === "warn"
        ? "text-warn-soft-fg"
        : tone === "bad"
          ? "text-bad-soft-fg"
          : tone === "accent"
            ? "text-accent-soft-fg"
            : tone === "muted"
              ? "text-muted"
              : "text-fg";
  return (
    <Card className="p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`text-2xl font-semibold tnum mt-0.5 ${color}`}>
        {value.toLocaleString()}
      </div>
      {hint ? <div className="text-[11px] text-subtle mt-0.5">{hint}</div> : null}
    </Card>
  );
}

function UploadFeedback({ response }: { response: UploadResponse }) {
  if (!response.ok) {
    return (
      <div className="mt-3 text-sm text-bad-soft-fg bg-bad-soft-bg rounded px-3 py-2">
        {response.error}
      </div>
    );
  }
  const r = response.result;
  return (
    <div className="mt-3 space-y-2 text-sm">
      <div className="text-good-soft-fg bg-good-soft-bg rounded px-3 py-2">
        Saved {r.totalParsed} rows — {r.matched} matched, {r.unmatched}{" "}
        unmatched.
      </div>
      {r.ambiguous.length > 0 ? (
        <div className="text-xs text-muted">
          {r.ambiguous.length} name
          {r.ambiguous.length === 1 ? " matched" : "s matched"} more than one
          person and went to the unmatched list:
          <ul className="list-disc ml-5 mt-1">
            {r.ambiguous.slice(0, 20).map((a) => (
              <li key={a.rawName}>
                {a.rawName}{" "}
                <span className="text-subtle">· {a.count} candidates</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function ExportFeedback({ response }: { response: EmailExportResponse }) {
  if (!response.ok) {
    return (
      <div className="text-sm text-bad-soft-fg bg-bad-soft-bg rounded px-3 py-2">
        {response.error}
      </div>
    );
  }
  if (response.rows === 0 && response.missing.length === 0) {
    return (
      <div className="text-xs text-muted">Nothing to download at this filter.</div>
    );
  }
  return (
    <div className="text-xs text-muted space-y-1">
      <div>
        Downloaded {response.rows.toLocaleString()} email
        {response.rows === 1 ? "" : "s"}.
      </div>
      {response.missing.length > 0 ? (
        <details>
          <summary className="cursor-pointer">
            {response.missing.length} member
            {response.missing.length === 1 ? " had" : "s had"} no email on
            PCO
          </summary>
          <ul className="list-disc ml-5 mt-1">
            {response.missing.slice(0, 50).map((m) => (
              <li key={m.pcoId}>
                <a href={`/people/${m.pcoId}`} className="hover:underline">
                  {m.fullName}
                </a>
              </li>
            ))}
            {response.missing.length > 50 ? (
              <li className="text-subtle">
                …and {response.missing.length - 50} more
              </li>
            ) : null}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function CcPushFeedback({ response }: { response: CcPushResponse }) {
  if (!response.ok) {
    return (
      <div className="text-sm text-bad-soft-fg bg-bad-soft-bg rounded px-3 py-2">
        {response.error}
      </div>
    );
  }
  const r = response.result;
  return (
    <div className="text-xs text-muted space-y-1 bg-good-soft-bg rounded px-3 py-2">
      <div className="text-good-soft-fg">
        {r.listExisted ? "Added to" : "Created"} list{" "}
        <span className="font-medium">&ldquo;{r.listName}&rdquo;</span> (CC id{" "}
        <code className="text-fg">{r.listId}</code>).{" "}
        {r.added.length} contact
        {r.added.length === 1 ? "" : "s"} upserted.
      </div>
      {r.missingEmail.length > 0 ? (
        <details>
          <summary className="cursor-pointer">
            {r.missingEmail.length} member
            {r.missingEmail.length === 1 ? " had" : "s had"} no email on PCO
          </summary>
          <ul className="list-disc ml-5 mt-1">
            {r.missingEmail.slice(0, 50).map((m) => (
              <li key={m.pcoId}>
                <a href={`/people/${m.pcoId}`} className="hover:underline">
                  {m.fullName}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {r.rejected.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-bad-soft-fg">
            {r.rejected.length} rejected by Constant Contact
          </summary>
          <ul className="list-disc ml-5 mt-1">
            {r.rejected.slice(0, 50).map((m, i) => (
              <li key={i}>
                <a href={`/people/${m.pcoId}`} className="hover:underline">
                  {m.fullName}
                </a>{" "}
                <span className="text-subtle">· {m.email}</span>
                <div className="text-[11px] text-subtle">{m.reason}</div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** Keep in sync with isConflictRow in src/lib/membership-cleanup.ts. */
function isConflictClient(r: CleanupRow): boolean {
  if (r.isHere && r.isGone) return true;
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
