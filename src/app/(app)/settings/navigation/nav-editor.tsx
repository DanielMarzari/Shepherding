"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import {
  DEFAULT_NAV_CONFIG,
  NAV_CONFIG_VERSION,
  PAGE_REGISTRY,
  type NavConfig,
  type NavGroup,
  type NavItemRef,
  type NavShowsOn,
  type Portal,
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
  const [portals, setPortals] = useState<Portal[]>(() =>
    clone(initial.portals ?? []),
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

  // When the selected layer is scoped to a specific portal, each page
  // card gets a home-icon toggle that picks the portal's landing page.
  // Null on home-hub / admin layers (no landing concept there).
  const selectedPortalId: string | null =
    selected?.showsOn && selected.showsOn.startsWith("portal:")
      ? selected.showsOn.slice("portal:".length)
      : null;
  const selectedPortal = selectedPortalId
    ? portals.find((p) => p.id === selectedPortalId) ?? null
    : null;
  function isLandingItem(it: NavItemRef): boolean {
    const l = selectedPortal?.landing;
    if (!l) return false;
    if (l.kind !== it.kind) return false;
    if (l.kind === "page" && it.kind === "page") return l.pageKey === it.pageKey;
    if (l.kind === "builder" && it.kind === "builder") return l.slug === it.slug;
    return false;
  }
  function toggleLanding(it: NavItemRef) {
    if (!selectedPortalId) return;
    mutatePortals((ps) => {
      const i = ps.findIndex((p) => p.id === selectedPortalId);
      if (i < 0) return;
      ps[i].landing = isLandingItem(it) ? undefined : it;
    });
  }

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
  const mutatePortals = (fn: (ps: Portal[]) => void) => {
    const next = clone(portals);
    fn(next);
    setPortals(next);
    setDirty(true);
    setMsg(null);
  };

  function save() {
    start(async () => {
      // Snap any group that still points at a deleted portal back to
      // "all" so the layer doesn't disappear from every view.
      const liveIds = new Set(portals.map((p) => p.id));
      const cleanedGroups = groups.map((g) =>
        g.showsOn && g.showsOn.startsWith("portal:") &&
        !liveIds.has(g.showsOn.slice("portal:".length))
          ? { ...g, showsOn: "all" as NavShowsOn }
          : g,
      );
      const res = await saveNavConfigAction({
        version: NAV_CONFIG_VERSION,
        portals,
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

      <PortalsPanel
        portals={portals}
        mutate={mutatePortals}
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
              {g.showsOn?.startsWith("portal:") && (
                <span className="text-[10px] text-subtle" title="Shows only inside a specific portal">⛪</span>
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
                  <option value="all">All</option>
                  <option value="admin">Admin</option>
                  {portals.map((p) => (
                    <option key={p.id} value={`portal:${p.id}`}>
                      {p.label}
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
                      {selectedPortal ? (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); toggleLanding(it); }}
                          aria-label={
                            isLandingItem(it)
                              ? `${itemLabel(it)} is the ${selectedPortal.label} landing page`
                              : `Make ${itemLabel(it)} the ${selectedPortal.label} landing page`
                          }
                          title={
                            isLandingItem(it)
                              ? `Landing page for ${selectedPortal.label} — click to clear`
                              : `Make this the landing page for ${selectedPortal.label}`
                          }
                          className={`absolute top-3 right-8 cursor-pointer transition-colors ${isLandingItem(it) ? "text-accent" : "text-subtle hover:text-fg"}`}
                        >
                          <HomeIcon filled={isLandingItem(it)} />
                        </button>
                      ) : null}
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

function HomeIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
    </svg>
  );
}

/** Portals management at the top of the Nav Builder. Each portal is a
 *  name plus an optional description, rendered as a compact card in a
 *  three-across grid alongside a dashed "+ Add" tile. Assign layers to
 *  the portal via each layer's Shows-on dropdown, and mark the landing
 *  page by clicking the home icon on a page card inside one of this
 *  portal's layers. */
function PortalsPanel({
  portals,
  mutate,
}: {
  portals: Portal[];
  mutate: (fn: (ps: Portal[]) => void) => void;
}) {
  const [open, setOpen] = useState(portals.length > 0);
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  function addPortal() {
    const id = `portal-${portals.length}-${Math.random().toString(36).slice(2, 7)}`;
    mutate((ps) => {
      ps.push({ id, label: "New portal" });
    });
    setJustAddedId(id);
    setOpen(true);
  }

  return (
    <div className="rounded-xl border border-border-soft overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left bg-bg-elev-2/40 hover:bg-bg-elev-2 cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">Portals</span>
          <span className="text-xs text-subtle">
            {portals.length === 0 ? "none yet" : `${portals.length} defined`}
          </span>
        </div>
        <span className="text-xs text-subtle">{open ? "Hide" : "Show"}</span>
      </button>
      {open ? (
        <div className="p-4">
          {portals.length === 0 ? (
            <p className="text-xs text-muted mb-3">
              A portal is a named view the left nav swaps into when a
              visitor opens it on <code>/portals</code>. Create one with
              the tile, then assign layers to it with each layer&apos;s
              Shows-on dropdown and click the home icon on a page card
              to mark that page as its landing.
            </p>
          ) : null}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {portals.map((p, i) => (
              <PortalCard
                key={p.id}
                portal={p}
                autoFocus={justAddedId === p.id}
                onDidFocus={() => setJustAddedId(null)}
                onChange={(patch) =>
                  mutate((ps) => {
                    Object.assign(ps[i], patch);
                  })
                }
                onDelete={() =>
                  mutate((ps) => {
                    ps.splice(i, 1);
                  })
                }
              />
            ))}
            <AddPortalTile onClick={addPortal} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PortalCard({
  portal,
  autoFocus,
  onDidFocus,
  onChange,
  onDelete,
}: {
  portal: Portal;
  autoFocus: boolean;
  onDidFocus: () => void;
  onChange: (patch: Partial<Portal>) => void;
  onDelete: () => void;
}) {
  const nameRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (autoFocus && nameRef.current) {
      nameRef.current.focus();
      nameRef.current.select();
      onDidFocus();
    }
  }, [autoFocus, onDidFocus]);
  return (
    <div className="group relative rounded-lg border border-border-soft bg-bg-elev-2/40 p-3 hover:border-border-strong transition-colors">
      <button
        type="button"
        onClick={onDelete}
        aria-label={`Delete ${portal.label}`}
        className="absolute top-2 right-2 text-subtle hover:text-warn-soft-fg text-xs opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
      >
        ✕
      </button>
      <input
        ref={nameRef}
        value={portal.label}
        onChange={(e) => onChange({ label: e.target.value })}
        aria-label="Portal name"
        placeholder="Portal name"
        className="w-full bg-transparent text-sm font-medium focus:outline-none focus:bg-bg rounded px-1 py-0.5 pr-6 placeholder:text-subtle"
      />
      <textarea
        value={portal.blurb ?? ""}
        onChange={(e) =>
          onChange({
            blurb: e.target.value.trim() ? e.target.value : undefined,
          })
        }
        rows={2}
        placeholder="Description (optional)"
        aria-label="Portal description"
        className="w-full text-xs text-muted bg-transparent focus:outline-none focus:bg-bg rounded px-1 py-0.5 mt-1 resize-none placeholder:text-subtle"
      />
    </div>
  );
}

function AddPortalTile({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-dashed border-border-soft p-3 text-accent hover:border-accent hover:bg-accent-soft-bg flex flex-col items-center justify-center gap-1 cursor-pointer min-h-[86px] transition-colors"
    >
      <span className="text-xl leading-none">＋</span>
      <span className="text-xs">Add a portal</span>
    </button>
  );
}
