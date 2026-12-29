import { posix } from "node:path";
import type { CatalogNote } from "./types";
import type { DirectoryMeta } from "../content/types";
import type { DirectoryLink } from "./archive-pagination";
import { url } from "../site.config";

export function seriesNavigation(
  note: CatalogNote,
  pages: CatalogNote[],
  directories: DirectoryMeta[],
  archive: DirectoryLink[],
  options: { hasCatalog?: boolean } = {},
) {
  if (note.kind === "landing" || note.unlisted || note.source === "link.md")
    return undefined;
  const listed = pages.filter(
    (n) => n.publish !== false && !n.unlisted && n.kind !== "landing",
  );
  const ownedDirectory = directories.find(
    (d) => !d.path.includes("/") && d.moc?.source === note.source,
  );
  if (ownedDirectory) {
    if (options.hasCatalog) return undefined;
    const folder = archive.find((d) => d.path === ownedDirectory.path);
    const label = folder?.label || ownedDirectory.title || "文章";
    return {
      previous: undefined,
      next: undefined,
      index: undefined,
      position: undefined,
      back: {
        label:
          label === "文章"
            ? "文章归档"
            : label.includes("归档")
              ? label
              : `${label}归档`,
        url: folder?.href || url("articles"),
      },
    };
  }
  const parent = posix.dirname(note.source);
  const mappedMocs = new Set(
    directories
      .filter((d) => !d.path.includes("/") && d.moc)
      .map((d) => d.moc!.source),
  );
  const siblings = listed.filter(
    (n) => posix.dirname(n.source) === parent && !mappedMocs.has(n.source),
  );
  const isIndex = (n: CatalogNote) =>
    n.isDirectoryIndex || posix.basename(n.source) === "index.md";
  const index = siblings.find(isIndex);
  const collator = new Intl.Collator("en", { numeric: true });
  const ordered = siblings
    .filter((n) => !isIndex(n))
    .sort(
      (a, b) =>
        (a.date || "9999").localeCompare(b.date || "9999") ||
        collator.compare(a.slug, b.slug) ||
        a.source.localeCompare(b.source, "en"),
    );
  const position = ordered.findIndex((n) => n.slug === note.slug);
  const root = note.source.includes("/") ? note.source.split("/")[0] : "";
  const metadata = directories.find((d) => d.path === parent);
  const rootMeta = root ? directories.find((d) => d.path === root) : undefined;
  const mocEntry = [
    metadata?.moc ? { moc: metadata.moc, meta: metadata } : undefined,
    rootMeta?.moc ? { moc: rootMeta.moc, meta: rootMeta } : undefined,
  ].find(
    (entry) =>
      entry &&
      entry.moc.url !== note.url &&
      listed.some((n) => n.source === entry.moc.source),
  );
  const folder =
    archive.find((d) => d.path === (parent === "." ? "" : parent)) ??
    archive.find((d) => d.path === root);
  const rootFolder = root ? archive.find((d) => d.path === root) : undefined;
  return {
    previous: position > 0 ? ordered[position - 1] : undefined,
    next: position >= 0 ? ordered[position + 1] : undefined,
    index: index?.slug !== note.slug ? index : undefined,
    position:
      position >= 0 && ordered.length > 1
        ? { current: position + 1, total: ordered.length }
        : undefined,
    back: mocEntry
      ? {
          label:
            mocEntry.meta.title ||
            (mocEntry.meta.path === root ? rootFolder?.label : folder?.label) ||
            mocEntry.moc.title ||
            "文章",
          url: mocEntry.moc.url,
        }
      : {
          label: metadata?.title || folder?.label || "文章",
          url: folder?.href || url("articles"),
        },
  };
}
