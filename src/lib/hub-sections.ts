import "server-only";
import { resolveNavConfig } from "./nav-config-db";
import { PAGE_REGISTRY, type NavShowsOn } from "./nav-registry";
import { listNavPages } from "./builder";
import { BUILDER_SEEDS } from "./builder-seeds";
import type { GalleryLink, GallerySection } from "./gallery-types";

/** Every layer of the hub, built from the org's nav config — the one thing
 *  /settings/navigation edits, so everything on the hub is editable there.
 *
 *  Every layer carries a `showsOn` value — "all" for the home hub,
 *  "admin" for the Settings page, or `ministry:<id>` for a specific
 *  ministry's left nav. These three surfaces are MUTUALLY exclusive:
 *  the moment a user enters a ministry via /ministries, the home-hub
 *  layers go away and only that ministry's layers remain. */
export function buildHubSections(orgId: number): GallerySection[] {
  return sectionsFor(orgId, "all");
}

/** The section a `?layer=` link names, by id or by its label as a slug
 *  ("Ministry Impact Reports" -> ministry-impact-reports). The label matters
 *  because resolveNavConfig files pages into an admin's own layer of the same
 *  name, which has a generated id (Faith Church's MIR layer is
 *  layer-10-kejpb), so a link cannot know the id. */
export function findSectionId(sections: GallerySection[], layer: string | undefined): string | undefined {
  if (!layer) return undefined;
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return (sections.find((s) => s.id === layer) ?? sections.find((s) => slug(s.label) === layer))?.id;
}

/** The layers that render on /settings, reached from the top-right menu. Same
 *  config, same Nav Builder — just a different `showsOn` value. */
export function buildSettingsSections(orgId: number): GallerySection[] {
  return sectionsFor(orgId, "admin");
}

/** The rail the hub renders while the user is "inside" a portal — only
 *  layers that have been marked to show on that specific portal. Empty
 *  when no layer targets it (caller's choice to show a placeholder or
 *  fall back to the full hub). */
export function buildPortalHubSections(orgId: number, portalId: string): GallerySection[] {
  return sectionsFor(orgId, `portal:${portalId}` as NavShowsOn);
}

function sectionsFor(orgId: number, target: NavShowsOn): GallerySection[] {
  const { config } = resolveNavConfig(orgId);

  // What a builder page is actually about. Without this every card in a layer
  // reads "Custom page.", which is no help at all when a layer holds forty
  // ministry reports. A saved page's own description wins; a page nobody has
  // opened yet falls back to its seed definition, so the card is useful before
  // the page exists.
  const describe = new Map<string, string>();
  for (const s of Object.values(BUILDER_SEEDS)) {
    if (s.description) describe.set(s.slug, s.description);
  }
  for (const p of listNavPages(orgId)) {
    const d = (p.description ?? "").trim();
    if (d) describe.set(p.slug, d);
  }

  const isPortal = target.startsWith("portal:");
  const sections: GallerySection[] = [];
  for (const g of config.groups) {
    const on = g.showsOn ?? ["all"];
    // Match: direct hit on the target, or — for portal views — the
    // "filtered" wildcard which means "show this tab on every portal
    // and let each item decide per-portal whether to appear".
    const direct = on.includes(target);
    const viaFiltered = isPortal && on.includes("filtered");
    if (!direct && !viaFiltered) continue;

    const links: GalleryLink[] = [];
    const seen = new Set<string>();
    const add = (l: GalleryLink) => {
      if (seen.has(l.href)) return;
      seen.add(l.href);
      links.push(l);
    };
    for (const it of g.items) {
      // Per-item filter only applies in a portal view AND only when the
      // tab is in "filtered" mode. In "filtered" mode every item has to
      // opt-in to the portal it should appear on; an untagged item shows
      // nowhere (Dan 2026-12-03: the untagged pages in his Faith
      // Students portal's MIR tab were only ever supposed to show in the
      // portals they were tagged for).
      if (isPortal && viaFiltered) {
        const itemOn = it.showsOn;
        if (!itemOn || itemOn.length === 0) continue;
        if (!itemOn.includes(target as `portal:${string}`)) continue;
      }
      if (it.kind === "page") {
        const def = PAGE_REGISTRY[it.pageKey];
        if (!def) continue;
        add({
          href: def.href,
          title: def.defaultLabel,
          description: def.description ?? "",
          ...(def.external ? { external: true } : {}),
        });
      } else {
        add({
          href: `/builder/${it.slug}`,
          title: it.label,
          description: describe.get(it.slug) ?? "Custom page.",
        });
      }
    }
    if (links.length) {
      sections.push({ id: g.id, label: g.label, icon: g.icon, blurb: g.blurb, links });
    }
  }
  return sections;
}
