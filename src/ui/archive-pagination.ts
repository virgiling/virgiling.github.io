import {
  buildFolderTree,
  groupArchiveDrawers,
  isTagDrawer,
  sortedFolders,
  stackNotes,
  type ArchiveConfig,
  type FolderNode,
} from "./archive";
import type { CatalogNote } from "./types";
import { folderFrameId } from "./shared";
import { url, siteConfig } from "../site.config";

export interface ArchiveSlice {
  root: FolderNode;
  rootIndex: number;
  part: number;
  parts: number;
}
export interface DirectoryLink {
  path: string;
  label: string;
  href: string;
  root: boolean;
  count: number;
  guideCount?: number;
}
export interface ArchivePagination {
  pages: ArchiveSlice[];
  directories: DirectoryLink[];
}
export const archiveRoute = (index: number) =>
  index === 0 ? "articles" : `articles/${index + 1}`;

export function buildArchivePagination(
  notes: CatalogNote[],
  config: ArchiveConfig & { pageSize?: number } = {},
): ArchivePagination {
  const size = config.pageSize ?? siteConfig.archive.pageSize;
  if (!Number.isInteger(size) || size < 1)
    throw new Error("Invalid archive page size");
  const roots = buildFolderTree(
    notes.filter(
      (n) => n.publish !== false && !n.unlisted && n.kind !== "landing",
    ),
    config.directories,
  ).map(groupArchiveDrawers);
  const order = config.rootOrder ?? [];
  roots.sort(
    (a, b) =>
      (order.includes(a.path) ? order.indexOf(a.path) : order.length) -
        (order.includes(b.path) ? order.indexOf(b.path) : order.length) ||
      a.path.localeCompare(b.path, "en"),
  );
  const pages: ArchiveSlice[] = [];
  const directories: DirectoryLink[] = [];
  function flatten(node: FolderNode): CatalogNote[] {
    return [
      ...stackNotes(node),
      ...sortedFolders(node.children.values()).flatMap(flatten),
    ];
  }
  function slice(
    node: FolderNode,
    ids: Set<string>,
    isFirstPart: boolean,
    seenIndexes: Set<string>,
  ): FolderNode {
    const children = [...node.children]
      .map(
        ([key, child]) =>
          [key, slice(child, ids, isFirstPart, seenIndexes)] as const,
      )
      .filter(([, child]) => child.members.size);
    const own = stackNotes(node).filter((n) => ids.has(n.slug));
    const indexOnly =
      Boolean(node.index) &&
      node.notes.length === 0 &&
      node.children.size === 0;
    const includeIndex =
      Boolean(node.index) &&
      (own.length > 0 || children.length > 0 || (isFirstPart && indexOnly));
    let indexPrimary = node.indexPrimary;
    if (includeIndex && node.index) {
      indexPrimary = !seenIndexes.has(node.path);
      if (indexPrimary) seenIndexes.add(node.path);
    }
    return {
      ...node,
      notes: own,
      children: new Map(children),
      indexPrimary,
      members: new Set([
        ...own.map((n) => n.slug),
        ...children.flatMap(([, c]) => [...c.members]),
        ...(includeIndex && node.index ? [node.index.slug] : []),
      ]),
    };
  }
  function hasDirectoryPath(node: FolderNode, path: string): boolean {
    if (isTagDrawer(node)) return false;
    return (
      node.path === path ||
      [...node.children.values()].some((child) => hasDirectoryPath(child, path))
    );
  }
  function countArticles(node: FolderNode): number {
    return (
      node.notes.length +
      [...node.children.values()].reduce(
        (sum, child) => sum + countArticles(child),
        0,
      )
    );
  }
  roots.forEach((root, rootIndex) => {
    const cards = flatten(root);
    const parts = Math.max(1, Math.ceil(cards.length / size));
    const firstPage = pages.length;
    const seenIndexes = new Set<string>();
    for (let part = 0; part < parts; part++) {
      const subset = slice(
        root,
        new Set(cards.slice(part * size, (part + 1) * size).map((n) => n.slug)),
        part === 0,
        seenIndexes,
      );
      pages.push({ root: subset, rootIndex, part, parts });
    }
    function mapDirectory(node: FolderNode, isRoot: boolean) {
      if (isTagDrawer(node)) return;
      const sliceIndex = isRoot
        ? firstPage
        : pages.findIndex(
            (page, idx) =>
              idx >= firstPage &&
              idx < firstPage + parts &&
              hasDirectoryPath(page.root, node.path),
          );
      const index = sliceIndex < 0 ? firstPage : sliceIndex;
      const articles = countArticles(node);
      const guides = Math.max(0, node.members.size - articles);
      directories.push({
        path: node.path,
        label: node.label,
        href: url(archiveRoute(index)) + "#" + folderFrameId(node.path),
        root: isRoot,
        count: articles,
        guideCount: guides || undefined,
      });
      sortedFolders(node.children.values()).forEach((n) =>
        mapDirectory(n, false),
      );
    }
    mapDirectory(root, true);
  });
  return { pages, directories };
}
