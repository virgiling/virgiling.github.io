import { posix } from "node:path";
import {
  buildFolderTree,
  isIndexNote,
  sortedFolders,
  type FolderNode,
} from "./archive";
import type { DirectoryLink } from "./archive-pagination";
import { freshnessStatus } from "./freshness";
import type { CatalogNote } from "./types";
import type { DirectoryMeta, Heading, Note } from "../content/types";
import type { siteConfig } from "../site.config";

export interface DirectoryCatalogItem {
  note: CatalogNote;
  stale: boolean;
}

export interface CatalogItinerary {
  heading: string;
  date: string;
  stops: { item: DirectoryCatalogItem; label: string }[];
}

export type CatalogRow =
  | { kind: "item"; item: DirectoryCatalogItem }
  | { kind: "itinerary"; itinerary: CatalogItinerary };

export interface DirectoryCatalogGroup {
  path: string;
  label: string;
  index?: CatalogNote;
  items: CatalogNote[];
  rows: CatalogRow[];
  children: DirectoryCatalogGroup[];
  totalCount: number;
  defaultOpen: boolean;
}

export interface DirectoryCatalogModel {
  path: string;
  heading: Heading;
  totalCount: number;
  items: CatalogNote[];
  rows: CatalogRow[];
  children: DirectoryCatalogGroup[];
  previewNotes: CatalogNote[];
  collapseSection: boolean;
  archiveHref?: string;
}

export interface CatalogFreshnessOptions {
  config: typeof siteConfig.freshness;
  asOf: string;
}

const collator = new Intl.Collator("en", { numeric: true });
const SEQUENTIAL_PREFIX = /^\d{1,3}[-_ ]/;
const EXPAND_ALL_THRESHOLD = 15;
const PREFIX_DELIMITERS = new Set(["-", "–", "—", "·", "：", ":"]);

export function isSequentialDirectory(
  path: string,
  notes: Pick<CatalogNote, "source">[],
): boolean {
  if (path.startsWith("01-courses/")) return true;
  if (notes.length < 2) return false;
  const prefixed = notes.filter((note) =>
    SEQUENTIAL_PREFIX.test(posix.basename(note.source, ".md")),
  ).length;
  return prefixed >= 2 && prefixed * 2 >= notes.length;
}

export function sortCatalogNotes(
  path: string,
  notes: CatalogNote[],
): CatalogNote[] {
  const sequential = isSequentialDirectory(path, notes);
  return [...notes].sort((a, b) => {
    const byDate = sequential
      ? (a.date || "9999").localeCompare(b.date || "9999")
      : (b.date || "").localeCompare(a.date || "");
    return (
      byDate ||
      collator.compare(a.slug, b.slug) ||
      a.source.localeCompare(b.source, "en")
    );
  });
}

function commonDelimitedPrefix(titles: string[]): string {
  if (titles.length < 2) return "";
  let shared = titles[0];
  for (let i = 1; i < titles.length && shared; i++) {
    let end = 0;
    while (
      end < shared.length &&
      end < titles[i].length &&
      shared[end] === titles[i][end]
    )
      end++;
    shared = shared.slice(0, end);
  }
  let cut = shared.length;
  while (cut > 0 && !PREFIX_DELIMITERS.has(shared[cut - 1])) cut--;
  return cut > 0 ? shared.slice(0, cut) : "";
}

function buildRows(path: string, items: DirectoryCatalogItem[]): CatalogRow[] {
  const allowItinerary =
    !path.startsWith("01-courses/") &&
    isSequentialDirectory(
      path,
      items.map((entry) => entry.note),
    );
  if (!allowItinerary) return items.map((item) => ({ kind: "item", item }));
  const rows: CatalogRow[] = [];
  for (let i = 0; i < items.length;) {
    const date = items[i].note.date;
    let end = i + 1;
    if (date) while (end < items.length && items[end].note.date === date) end++;
    const run = items.slice(i, end);
    const prefix =
      run.length >= 2
        ? commonDelimitedPrefix(run.map((entry) => entry.note.title))
        : "";
    const heading = prefix ? prefix.replace(/[\s\-–—·：:]+$/, "").trim() : "";
    const stops =
      prefix && heading
        ? run.map((item) => ({
            item,
            label: item.note.title.slice(prefix.length).trim(),
          }))
        : [];
    if (stops.length >= 2 && stops.every((stop) => Boolean(stop.label)))
      rows.push({ kind: "itinerary", itinerary: { heading, date, stops } });
    else for (const item of run) rows.push({ kind: "item", item });
    i = end;
  }
  return rows;
}

function isStaleNote(
  note: CatalogNote,
  freshness?: CatalogFreshnessOptions,
): boolean {
  if (!freshness) return false;
  return (
    freshnessStatus(
      {
        source: note.source,
        date: note.date,
        updated: note.updated,
        reviewed: note.reviewed || "",
        reviewAfter: note.reviewAfter || "",
        stale: note.stale,
        staleAfter: note.staleAfter,
      },
      freshness.config,
      freshness.asOf,
    ) !== null
  );
}

function findNode(roots: FolderNode[], path: string): FolderNode | undefined {
  const parts = path.split("/").filter(Boolean);
  if (!parts.length) return undefined;
  let current = roots.find((root) => root.path === parts[0]);
  for (let i = 1; i < parts.length && current; i++)
    current = current.children.get(parts[i]);
  return current;
}

function uniqueHeadingId(headings: Pick<Heading, "id">[], base: string) {
  const used = new Set(headings.map((h) => h.id));
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

export function directoryCatalog(
  note: Pick<
    CatalogNote,
    "slug" | "source" | "kind" | "unlisted" | "isDirectoryIndex"
  > &
    Pick<Note, "headings" | "links">,
  listed: CatalogNote[],
  directories: DirectoryMeta[],
  archive: DirectoryLink[] = [],
  freshness?: CatalogFreshnessOptions,
): DirectoryCatalogModel | undefined {
  if (note.unlisted || note.kind === "landing") return undefined;
  const ownedRoot = directories.find(
    (directory) =>
      !directory.path.includes("/") && directory.moc?.source === note.source,
  );
  const isIndex = isIndexNote(note);
  const targetPath = ownedRoot
    ? ownedRoot.path
    : isIndex
      ? posix.dirname(note.source)
      : "";
  if (!targetPath || targetPath === ".") return undefined;

  const discoverable = listed.filter(
    (page) =>
      page.publish !== false && !page.unlisted && page.kind !== "landing",
  );
  const roots = buildFolderTree(discoverable, directories);
  const target = findNode(roots, targetPath);
  if (!target) return undefined;

  const linked = new Set(note.links);
  const seenPreviews = new Set<string>();
  const previewNotes: CatalogNote[] = [];
  let linkedCount = 0;

  const recordPreview = (entry: CatalogNote) => {
    if (seenPreviews.has(entry.slug)) return;
    seenPreviews.add(entry.slug);
    previewNotes.push(entry);
  };

  function buildSubtree(node: FolderNode): DirectoryCatalogGroup {
    const items = sortCatalogNotes(
      node.path,
      node.notes.filter((entry) => entry.slug !== note.slug),
    );
    const wrapped = items.map((entry) => {
      if (linked.has(entry.slug)) linkedCount++;
      recordPreview(entry);
      return { note: entry, stale: isStaleNote(entry, freshness) };
    });
    const index =
      node.index && node.index.slug !== note.slug ? node.index : undefined;
    if (index) recordPreview(index);
    const children = sortedFolders(node.children.values())
      .map(buildSubtree)
      .filter(
        (child) =>
          child.totalCount > 0 ||
          Boolean(child.index) ||
          child.children.length > 0,
      );
    const totalCount =
      items.length + children.reduce((sum, child) => sum + child.totalCount, 0);
    return {
      path: node.path,
      label: node.label,
      index,
      items,
      rows: buildRows(node.path, wrapped),
      children,
      totalCount,
      defaultOpen: true,
    };
  }

  const rootGroup = buildSubtree(target);
  if (rootGroup.totalCount === 0 && rootGroup.children.length === 0)
    return undefined;

  const defaultOpen = rootGroup.totalCount <= EXPAND_ALL_THRESHOLD;
  if (!defaultOpen) {
    const fold = (groups: DirectoryCatalogGroup[]) => {
      for (const group of groups) {
        group.defaultOpen = false;
        fold(group.children);
      }
    };
    fold(rootGroup.children);
  }

  const collapseSection =
    isIndex &&
    rootGroup.totalCount > 0 &&
    linkedCount * 2 >= rootGroup.totalCount;
  const depth = note.headings.some((h) => h.depth === 1) ? 1 : 2;
  const text = "收录文章";
  const heading: Heading = {
    id: uniqueHeadingId(note.headings, "directory-catalog"),
    text,
    depth,
    trail: [text],
  };

  return {
    path: target.path,
    heading,
    totalCount: rootGroup.totalCount,
    items: rootGroup.items,
    rows: rootGroup.rows,
    children: rootGroup.children,
    previewNotes,
    collapseSection,
    archiveHref: archive.find((entry) => entry.path === target.path)?.href,
  };
}

export function catalogPreviewNotes(
  model: DirectoryCatalogModel | undefined,
): CatalogNote[] {
  return model?.previewNotes ?? [];
}
