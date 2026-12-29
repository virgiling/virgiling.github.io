import { classifyContentPath } from "../content-policy";
import type { DirectoryMeta } from "../content/types";
import type { CatalogNote } from "./types";

export interface FolderNode {
  label: string;
  path: string;
  children: Map<string, FolderNode>;
  notes: CatalogNote[];
  members: Set<string>;
  moc?: CatalogNote;
  index?: CatalogNote;
  indexPrimary?: boolean;
  tagGroup?: string;
  untagged?: boolean;
  sortOrder?: number;
}
export interface ArchiveConfig {
  directories?: DirectoryMeta[];
  rootOrder?: string[];
}
export const isIndexNote = (
  note: Pick<CatalogNote, "source" | "isDirectoryIndex">,
) => Boolean(note.isDirectoryIndex) || /(?:^|\/)index\.md$/.test(note.source);
export const isTagDrawer = (node: Pick<FolderNode, "tagGroup" | "untagged">) =>
  node.tagGroup !== undefined || Boolean(node.untagged);
function folder(path: string, label: string): FolderNode {
  return { label, path, children: new Map(), notes: [], members: new Set() };
}
// One canonical source path per note. Tags never determine archive membership.
export function buildFolderTree(
  notes: CatalogNote[],
  directories: DirectoryMeta[] = [],
): FolderNode[] {
  const roots = new Map<string, FolderNode>();
  const seen = new Map<string, string>();
  const titles = new Map(directories.map((d) => [d.path, d.title]));
  for (const note of notes) {
    if (classifyContentPath(note.source) !== "markdown")
      throw new Error(
        `Archive requires a public Markdown source: ${note.source}`,
      );
    if (seen.has(note.slug)) {
      if (seen.get(note.slug) !== note.source)
        throw new Error(`Conflicting source paths for ${note.slug}`);
      continue;
    }
    seen.set(note.slug, note.source);
    const folders = note.source.replaceAll("\\", "/").split("/").slice(0, -1);
    const parts = folders.length ? folders : [""];
    let siblings = roots,
      path = "";
    for (let i = 0; i < parts.length; i++) {
      path += (path ? "/" : "") + parts[i];
      if (!siblings.has(parts[i]))
        siblings.set(
          parts[i],
          folder(path, titles.get(path) || parts[i] || "根目录"),
        );
      const node = siblings.get(parts[i])!;
      node.members.add(note.slug);
      if (i === parts.length - 1) node.notes.push(note);
      siblings = node.children;
    }
  }
  const bySource = new Map(notes.map((n) => [n.source, n]));
  const mapped = new Set<string>();
  for (const directory of directories) {
    if (!directory.path || directory.path.includes("/") || !directory.moc)
      continue;
    const moc = bySource.get(directory.moc.source);
    if (!moc || moc.publish !== true || moc.unlisted || mapped.has(moc.source))
      continue;
    if (!roots.has(directory.path))
      roots.set(directory.path, folder(directory.path, directory.title));
    roots.get(directory.path)!.moc = moc;
    mapped.add(moc.source);
  }
  function prune(nodes: Map<string, FolderNode>) {
    for (const [key, node] of nodes) {
      node.notes = node.notes.filter((n) => !mapped.has(n.source));
      if (node.path.includes("/")) {
        const index = node.notes.find(
          (n) => isIndexNote(n) && n.publish !== false && !n.unlisted,
        );
        if (index) {
          node.index = index;
          node.indexPrimary = true;
          if (!titles.has(node.path) && index.title) node.label = index.title;
          node.notes = node.notes.filter((n) => n.slug !== index.slug);
        }
      }
      prune(node.children);
      node.members = new Set([
        ...node.notes.map((n) => n.slug),
        ...[...node.children.values()].flatMap((n) => [...n.members]),
        ...(node.moc ? [node.moc.slug] : []),
        ...(node.index ? [node.index.slug] : []),
      ]);
      if (!node.members.size) nodes.delete(key);
    }
  }
  prune(roots);
  // Standalone root pages have their own navigation. Keep mapped root MoCs
  // above, but do not invent an archive frame for the filesystem root.
  return [...roots.values()].filter((root) => root.path);
}
/** Archive display grouping: real subdirectories first, then exclusive
 * primary-tag drawers for large flat note lists spanning multiple topics. */
export function groupArchiveDrawers(node: FolderNode): FolderNode {
  const children = new Map<string, FolderNode>();
  for (const [key, child] of node.children)
    children.set(key, groupArchiveDrawers(child));
  if (node.index || node.notes.some(isIndexNote) || node.notes.length < 10)
    return { ...node, children };
  const buckets = new Map<string, CatalogNote[]>();
  for (const note of node.notes) {
    const primary = note.tags[0] || "";
    buckets.set(primary, [...(buckets.get(primary) || []), note]);
  }
  const substantive = [...buckets.entries()].filter(
    ([tag, items]) => Boolean(tag) && items.length >= 2,
  ).length;
  if (buckets.size < 2 || substantive < 2) return { ...node, children };
  const ordered = [...buckets.entries()].sort(
    ([tagA, listA], [tagB, listB]) =>
      Number(!tagA) - Number(!tagB) ||
      listB.length - listA.length ||
      tagA.localeCompare(tagB, "zh-CN"),
  );
  ordered.forEach(([tag, items], order) => {
    const key = tag ? `tag:${tag}` : "tag:__untagged__";
    const child: FolderNode = {
      label: tag || "其他",
      path: `${node.path}::${key}`,
      children: new Map(),
      notes: items,
      members: new Set(items.map((n) => n.slug)),
      tagGroup: tag || undefined,
      untagged: !tag || undefined,
      sortOrder: 1000 + order,
    };
    children.set(key, child);
  });
  return { ...node, notes: [], children };
}
export const sortedFolders = (nodes: Iterable<FolderNode>) =>
  [...nodes].sort(
    (a, b) =>
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
      a.path.localeCompare(b.path, "en"),
  );
export function stackNotes(node: FolderNode) {
  return [...node.notes].sort(
    (a, b) =>
      Number(isIndexNote(b)) - Number(isIndexNote(a)) ||
      String(b.date || "").localeCompare(a.date || "") ||
      a.slug.localeCompare(b.slug, "en"),
  );
}
