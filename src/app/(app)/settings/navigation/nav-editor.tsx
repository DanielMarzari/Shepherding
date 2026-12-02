"use client";

import { useRef, useState, useTransition } from "react";
import {
  DEFAULT_NAV_CONFIG,
  NAV_CONFIG_VERSION,
  PAGE_REGISTRY,
  type Ministry,
  type NavConfig,
  type NavGroup,
  type NavItemRef,
  type NavShowsOn,
} from "@/lib/nav-registry";
import { NavIcon, NAV_ICONS } from "@/components/NavIcon";
import { saveNavConfigAction, createNavPageAction } from "./actions";

interface BuilderPageRef { slug: string; title: string }

const clone = <T,>(v: T): T => structuredClone(v);
const itemLabel = (it: NavItemRef) => (it.kind === "builder" ? it.label : PAGE_REGISTRY[it.pageKey]?.defaultLabel ?? it.pageKey);
/** The same copy the hub card shows, so the editor reads like the result. */
const itemDesc = (it: NavItemRef) =>
  it.kind === "builder" ? "Page Builder page" : PAGE_REGISTRY[it.pageKey]?.description ?? "Page";
const itemKey = (it: NavItemRef) => (it.kind === "builder" ? `builder:${it.slug}` : it.pageKey);


/** WYSIWYG nav/hub builder: looks like the real hub (left rail of layers + a
 *  right panel of that layer's pages).
 *
 *  EVERY layer is listed, with no exceptions. The Settings & Integration group
 *  used to be filtered out here and quietly re-attached on save, so the two
 *  tabs on /settings were live and uneditable — the same defect as the old
 *  hardcoded hub sections. A layer's surface is now a control, not a filter. */
export function NavEditor({
  initial,
  builderPages,
  isAdmin,
}: {
  initial: NavConfig;
  builderPages: BuilderPageRef[];
  isAdmin: boolean;
}) {
  const [groups, setGroups] = useState<NavGroup[]>(() => clone(initial.groups));
  const [ministries, setMinistries] = useState<Ministry[]>(() =>
    clone(initial.ministries ?? []),
  );
  const [sel, setSel] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [iconPicking, setIconPicking] = useState(false);
  const [newName, setNewName] = useState("");
  const dragLayer = useRef<number | null>(null);
  const dragCard = useRef<{ gi: number; ii: number } | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const selIndex = Math.min(sel, groups.length - 1);
  const selected = groups[selIndex];

  // What's on THIS layer — those are the only pages the picker hides.
  // A page already placed on another layer still shows up here, because
  // a page can legitimately live in several layers at once (a popular
  // report cross-referenced from two hubs, for example). Hiding it
  // globally made every placed page unavailable everywhere else.
  const onSelectedPages = new Set<string>();
  const onSelectedSlugs = new Set<string>();
  for (const it of selected?.items ?? []) {
    if (it.kind === "page") onSelectedPages.add(it.pageKey);
    else onSelectedSlugs.add(it.slug);
  }
  // Alphabetical by the label shown on the chip, so the picker is skimmable
  // rather than ordered by whatever insertion the registry happened to see.
  const unassignedRegistry = Object.keys(PAGE_REGISTRY)
    .filter((k) => !onSelectedPages.has(k))
    .sort((a, b) =>
      PAGE_REGISTRY[a].defaultLabel.localeCompare(PAGE_REGISTRY[b].defaultLabel),
    );
  // Builder slugs and registry page keys are SEPARATE namespaces, so a builder
  // page must not be judged by whether its slug happens to collide with a page
  // key.
  const availableBuilder = builderPages
    .filter((p) => !onSelectedSlugs.has(p.slug))
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title));

  const mutate = (fn: (gs: NavGroup[]) => void) => {
    const next = clone(groups);
    fn(next);
    setGroups(next);
    setDirty(true);
    setMsg(null);
  };
  const mutateMinistries = (fn: (ms: Ministry[]) => void) => {
    const next = clone(ministries);
    fn(next);
    setMinistries(next);
    setDirty(true);
    setMsg(null);
  };

  function save() {
    start(async () => {
      // Snap any group that still points at a deleted ministry back to
      // "all" so the layer doesn't disappear from every view.
      const liveIds = new Set(ministries.map((m) => m.id));
      const cleanedGroups = groups.map((g) =>
        g.showsOn && g.showsOn.startsWith("ministry:") &&
        !liveIds.has(g.showsOn.slice("ministry:".length))
          ? { ...g, showsOn: "all" as NavShowsOn }
          : g,
      );
      const res = await saveNavConfigAction({
        version: NAV_CONFIG_VERSION,
        ministries,
        groups: cleanedGroups,
      });
      setMsg({ ok: res.ok, text: res.message });
      if (res.ok) setDirty(false);
    });
  }
  function addLayer() {
    mutate((gs) => { gs.push({ id: `layer-${gs.length}-${Math.random().toString(36).slice(2, 7)}`, label: "New layer", mode: "top", icon: "layers", items: [] }); });
    setSel(groups.length);
  }
  const addItem = (it: NavItemRef) => mutate((gs) => { gs[selIndex].items.push(it); });
  function createNew() {
    const name = newName.trim();
    if (!name) return;
    start(async () => {
      const res = await createNavPageAction(name);
      if ("error" in res) { setMsg({ ok: false, text: res.error }); return; }
      mutate((gs) => { gs[selIndex].items.push({ kind: "builder", slug: res.slug, label: res.title }); });
      setNewName("");
      setPicking(false);
    });
  }

  function dropOnLayer(toGi: number) {
    if (dragCard.current) {
      const from = dragCard.current;
      mutate((gs) => { const [it] = gs[from.gi].items.splice(from.ii, 1); gs[toGi].items.push(it); });
      dragCard.current = null;
    } else if (dragLayer.current != null && dragLayer.current !== toGi) {
      const from = dragLayer.current;
      mutate((gs) => { const [g] = gs.splice(from, 1); let idx = toGi; if (from < toGi) idx--; gs.splice(idx, 0, g); });
      setSel(toGi);
      dragLayer.current = null;
    }
    setOver(null);
  }
  function dropOnCard(gi: number, toIi: number) {
    if (!dragCard.current) return;
    const from = dragCard.current;
    mutate((gs) => { const [it] = gs[from.gi].items.splice(from.ii, 1); let idx = toIi; if (from.gi === gi && from.ii < toIi) idx--; gs[gi].items.splice(Math.max(0, idx), 0, it); });
    dragCard.current = null;
    setOver(null);
  }

  if (!isAdmin) return <p className="text-sm text-muted">Only admins can edit the navigation.</p>;

  return (
    <div className="space-y-4" onDragEnd={() => { dragLayer.current = null; dragCard.current = null; setOver(null); }}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={pending || !dirty}
          className="text-sm px-3 py-1.5 rounded-lg border border-accent text-accent hover:bg-accent hover:text-bg disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-accent cursor-pointer transition-colors">
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={() => { setGroups(clone(DEFAULT_NAV_CONFIG.groups)); setSel(0); setDirty(true); setMsg(null); }}
          disabled={pending} className="text-sm px-3 py-1.5 rounded-lg border border-border-soft text-muted hover:text-fg hover:border-accent cursor-pointer transition-colors">
          Reset to default
        </button>
        {dirty && !msg && <span className="text-xs text-subtle">Unsaved changes</span>}
        {msg && <span className={`text-xs ${msg.ok ? "text-good-soft-fg" : "text-warn-soft-fg"}`}>{msg.text}</span>}
        <span className="text-xs text-subtle ml-auto hidden md:block">Your home hub — drag layers and pages to arrange.</span>
      </div>

      <MinistriesPanel
        ministries={ministries}
        mutate={mutateMinistries}
        builderPages={builderPages}
      />

      <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-0 rounded-xl border border-border-soft overflow-hidden">
        {/* Rail = layers */}
        <div className="bg-bg-elev-2/40 border-b md:border-b-0 md:border-r border-border-soft p-2.5 space-y-1">
          {groups.map((g, gi) => (
            <div
              key={gi}
              draggable
              onDragStart={() => { dragLayer.current = gi; }}
              onDragOver={(e) => { if (dragLayer.current != null || dragCard.current) { e.preventDefault(); setOver(`layer:${gi}`); } }}
              onDrop={(e) => { e.preventDefault(); dropOnLayer(gi); }}
              onClick={() => { setSel(gi); setIconPicking(false); setPicking(false); }}
              className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${over === `layer:${gi}` ? "ring-1 ring-accent" : ""} ${gi === selIndex ? "bg-bg-elev-2 text-fg" : "text-muted hover:text-fg hover:bg-bg-elev-2"}`}
            >
              <span className="cursor-grab active:cursor-grabbing text-subtle select-none" aria-hidden>⠿</span>
              <NavIcon id={g.icon || "layers"} size={15} className="shrink-0 text-subtle" />
              <input
                value={g.label}
                onChange={(e) => mutate((gs) => { gs[gi].label = e.target.value; })}
                onClick={(e) => e.stopPropagation()}
                aria-label="Layer name"
                className="flex-1 min-w-0 bg-transparent text-sm font-medium focus:outline-none focus:bg-bg rounded px-1 py-0.5"
              />
              {g.showsOn === "admin" && <span className="text-[10px] text-subtle" title="Shows on the Settings page">⚙</span>}
              {g.showsOn?.startsWith("ministry:") && (
                <span className="text-[10px] text-subtle" title="Shows only inside a specific ministry">⛪</span>
              )}
              <span className="text-[11px] text-subtle tnum">{g.items.length}</span>
              <button type="button" onClick={(e) => { e.stopPropagation(); mutate((gs) => { gs.splice(gi, 1); }); if (selIndex >= gi) setSel(Math.max(0, selIndex - 1)); }}
                aria-label="Delete layer" className="opacity-0 group-hover:opacity-100 text-subtle hover:text-warn-soft-fg text-xs cursor-pointer">✕</button>
            </div>
          ))}
          <button type="button" onClick={addLayer}
            className="w-full text-left px-2 py-1.5 rounded-lg text-sm text-accent hover:bg-accent-soft-bg cursor-pointer">
            + Add a layer
          </button>
        </div>

        {/* Panel = selected layer's pages */}
        <div className="p-4 md:p-5 min-w-0">
          {!selected ? (
            <div className="text-sm text-muted">Add a layer to start.</div>
          ) : (
            <>
              <div className="flex items-center gap-2 mb-1">
                <button type="button" onClick={() => setIconPicking((v) => !v)} aria-label="Choose an icon"
                  className="w-9 h-9 rounded-lg border border-border-soft grid place-items-center text-fg hover:border-accent cursor-pointer shrink-0">
                  <NavIcon id={selected.icon || "layers"} size={18} />
                </button>
                <input
                  value={selected.label}
                  onChange={(e) => mutate((gs) => { gs[selIndex].label = e.target.value; })}
                  aria-label="Layer title"
                  className="text-lg font-semibold tracking-tight bg-transparent focus:outline-none focus:bg-bg-elev-2 rounded px-1 flex-1 min-w-0"
                />
              </div>
              {iconPicking && (
                <div className="rounded-xl border border-border-soft p-2 mb-3 flex flex-wrap gap-1">
                  {NAV_ICONS.map((ic) => (
                    <button key={ic.id} type="button" title={ic.label}
                      onClick={() => { mutate((gs) => { gs[selIndex].icon = ic.id; }); setIconPicking(false); }}
                      className={`w-9 h-9 rounded-lg grid place-items-center cursor-pointer transition-colors ${selected.icon === ic.id ? "bg-accent text-bg" : "text-muted hover:text-fg hover:bg-bg-elev-2"}`}>
                      <NavIcon id={ic.id} size={17} />
                    </button>
                  ))}
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-subtle mb-2">
                Shows on
                <select
                  value={selected.showsOn ?? "all"}
                  onChange={(e) =>
                    mutate((gs) => {
                      gs[selIndex].showsOn = e.target.value as NavShowsOn;
                    })
                  }
                  className="bg-bg-elev-2 border border-border-soft rounded-lg px-2 py-1 text-xs cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <option value="all">All (home hub)</option>
                  <option value="admin">Admin (Settings page)</option>
                  {ministries.map((m) => (
                    <option key={m.id} value={`ministry:${m.id}`}>
                      Ministry · {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <input
                value={selected.blurb ?? ""}
                onChange={(e) => mutate((gs) => { gs[selIndex].blurb = e.target.value.trim() ? e.target.value : undefined; })}
                placeholder="Describe this layer (optional)"
                aria-label="Layer description"
                className="w-full text-sm text-muted bg-transparent focus:outline-none focus:bg-bg-elev-2 rounded px-1 mb-3 placeholder:text-subtle"
              />

              {selected.items.length === 0 ? (
                <div
                  className={`rounded-lg border border-dashed px-5 py-8 text-center text-sm text-muted mb-3 ${over === `body:${selIndex}` ? "border-accent bg-accent-soft-bg" : "border-border-soft"}`}
                  onDragOver={(e) => { if (dragCard.current) { e.preventDefault(); setOver(`body:${selIndex}`); } }}
                  onDrop={(e) => { e.preventDefault(); dropOnCard(selIndex, 0); }}
                >
                  No pages here yet — add one below.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mb-3">
                  {selected.items.map((it, ii) => (
                    <div
                      key={itemKey(it)}
                      draggable
                      onDragStart={(e) => { e.stopPropagation(); dragCard.current = { gi: selIndex, ii }; }}
                      onDragOver={(e) => { if (dragCard.current) { e.preventDefault(); setOver(`card:${selIndex}:${ii}`); } }}
                      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); dropOnCard(selIndex, ii); }}
                      className={`group relative rounded-xl border p-4 bg-bg-elev/40 cursor-grab active:cursor-grabbing transition-colors ${over === `card:${selIndex}:${ii}` ? "border-accent" : "border-border-soft"}`}
                    >
                      <button type="button" onClick={() => mutate((gs) => { gs[selIndex].items.splice(ii, 1); })}
                        aria-label={`Remove ${itemLabel(it)}`} className="absolute top-3 right-3 text-subtle hover:text-warn-soft-fg text-sm cursor-pointer">✕</button>
                      <div className="flex items-center gap-2 pr-6">
                        <span aria-hidden className="text-subtle text-xs">⠿</span>
                        <span className="font-semibold text-sm truncate">{itemLabel(it)}</span>
                      </div>
                      <div className="text-[11px] text-subtle mt-1 line-clamp-2">{itemDesc(it)}</div>
                    </div>
                  ))}
                </div>
              )}

              {!picking ? (
                <button type="button" onClick={() => setPicking(true)}
                  className="text-sm px-3 py-1.5 rounded-lg border border-dashed border-border-soft text-accent hover:border-accent hover:bg-accent-soft-bg cursor-pointer">
                  + Add a page
                </button>
              ) : (
                <div className="rounded-xl border border-border-soft p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-medium uppercase tracking-wider text-subtle">Add a page to “{selected.label}”</div>
                    <button type="button" onClick={() => setPicking(false)} className="text-xs text-subtle hover:text-fg cursor-pointer">Done</button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Name a new page…"
                      onKeyDown={(e) => { if (e.key === "Enter") createNew(); }}
                      className="flex-1 bg-bg border border-border-soft rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent" />
                    <button type="button" onClick={createNew} disabled={pending || !newName.trim()}
                      className="text-xs px-2.5 py-1.5 rounded-lg border border-accent text-accent hover:bg-accent hover:text-bg disabled:opacity-40 cursor-pointer">Create new</button>
                  </div>
                  {(unassignedRegistry.length > 0 || availableBuilder.length > 0) ? (
                    <div>
                      <div className="text-[11px] text-subtle mb-1.5">or add one you already have</div>
                      <div className="flex flex-wrap gap-1.5 max-h-56 overflow-y-auto">
                        {unassignedRegistry.map((k) => (
                          <button key={k} type="button" onClick={() => addItem({ kind: "page", pageKey: k })}
                            title={PAGE_REGISTRY[k].description ?? PAGE_REGISTRY[k].defaultLabel}
                            className="text-xs px-2 py-1 rounded-lg border border-border-soft hover:border-accent hover:text-accent cursor-pointer">
                            {PAGE_REGISTRY[k].defaultLabel}
                          </button>
                        ))}
                        {availableBuilder.map((p) => (
                          <button key={p.slug} type="button" onClick={() => addItem({ kind: "builder", slug: p.slug, label: p.title })}
                            className="text-xs px-2 py-1 rounded-lg border border-border-soft hover:border-accent hover:text-accent cursor-pointer">
                            {p.title} <span className="text-subtle">· builder</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-subtle">Every existing page is already placed. Create a new one above.</div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** The ministries management panel at the top of the Nav Builder. Each
 *  ministry has a label, blurb, and an optional landing page (the page
 *  a visitor lands on when they open the ministry from /ministries). */
function MinistriesPanel({
  ministries,
  mutate,
  builderPages,
}: {
  ministries: Ministry[];
  mutate: (fn: (ms: Ministry[]) => void) => void;
  builderPages: BuilderPageRef[];
}) {
  const [open, setOpen] = useState(ministries.length > 0);
  const registryOptions = Object.entries(PAGE_REGISTRY)
    .map(([k, def]) => ({ key: `page:${k}`, label: def.defaultLabel }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const builderOptions = builderPages
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((p) => ({ key: `builder:${p.slug}`, label: p.title }));
  return (
    <div className="rounded-xl border border-border-soft overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left bg-bg-elev-2/40 hover:bg-bg-elev-2 cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">Ministries</span>
          <span className="text-xs text-subtle">
            {ministries.length === 0 ? "none yet" : `${ministries.length} defined`}
          </span>
        </div>
        <span className="text-xs text-subtle">{open ? "Hide" : "Show"}</span>
      </button>
      {open ? (
        <div className="p-4 space-y-3">
          {ministries.length === 0 ? (
            <p className="text-xs text-muted">
              A ministry collects a set of pages into its own left-nav view.
              Visitors pick a ministry at <code>/ministries</code> and the
              left nav scopes to that ministry&apos;s layers until they leave.
              Assign layers to a ministry with the &ldquo;Shows on&rdquo;
              dropdown on each layer below.
            </p>
          ) : (
            <ul className="space-y-2">
              {ministries.map((m, i) => (
                <li
                  key={m.id}
                  className="rounded-lg border border-border-soft p-3 space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <input
                      value={m.label}
                      onChange={(e) =>
                        mutate((ms) => {
                          ms[i].label = e.target.value;
                        })
                      }
                      aria-label="Ministry name"
                      className="flex-1 bg-transparent border-b border-border-soft text-sm font-medium focus:outline-none focus:border-accent px-1 py-0.5"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        mutate((ms) => {
                          ms.splice(i, 1);
                        })
                      }
                      aria-label={`Delete ${m.label}`}
                      className="text-subtle hover:text-warn-soft-fg text-xs"
                    >
                      ✕ Delete
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="flex items-center gap-1 text-subtle">
                      Landing
                      <select
                        value={
                          m.landing?.kind === "page"
                            ? `page:${m.landing.pageKey}`
                            : m.landing?.kind === "builder"
                              ? `builder:${m.landing.slug}`
                              : ""
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          mutate((ms) => {
                            if (!v) {
                              ms[i].landing = undefined;
                            } else if (v.startsWith("page:")) {
                              ms[i].landing = {
                                kind: "page",
                                pageKey: v.slice("page:".length),
                              };
                            } else if (v.startsWith("builder:")) {
                              const slug = v.slice("builder:".length);
                              const b = builderPages.find((p) => p.slug === slug);
                              ms[i].landing = {
                                kind: "builder",
                                slug,
                                label: b?.title ?? slug,
                              };
                            }
                          });
                        }}
                        className="bg-bg-elev-2 border border-border-soft rounded px-2 py-1 text-xs"
                      >
                        <option value="">— ministry&apos;s hub view —</option>
                        <optgroup label="Registered pages">
                          {registryOptions.map((o) => (
                            <option key={o.key} value={o.key}>
                              {o.label}
                            </option>
                          ))}
                        </optgroup>
                        {builderOptions.length > 0 ? (
                          <optgroup label="Builder pages">
                            {builderOptions.map((o) => (
                              <option key={o.key} value={o.key}>
                                {o.label}
                              </option>
                            ))}
                          </optgroup>
                        ) : null}
                      </select>
                    </label>
                  </div>
                  <input
                    value={m.blurb ?? ""}
                    onChange={(e) =>
                      mutate((ms) => {
                        ms[i].blurb = e.target.value.trim()
                          ? e.target.value
                          : undefined;
                      })
                    }
                    placeholder="One-line description for the portal card (optional)"
                    aria-label="Ministry blurb"
                    className="w-full text-xs text-muted bg-transparent focus:outline-none focus:bg-bg-elev-2 rounded px-1 py-0.5 placeholder:text-subtle"
                  />
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() =>
              mutate((ms) => {
                ms.push({
                  id: `min-${ms.length}-${Math.random().toString(36).slice(2, 7)}`,
                  label: "New ministry",
                });
              })
            }
            className="text-sm px-3 py-1.5 rounded-lg border border-dashed border-border-soft text-accent hover:border-accent hover:bg-accent-soft-bg cursor-pointer"
          >
            + Add a ministry
          </button>
        </div>
      ) : null}
    </div>
  );
}
