import type { Root } from "mdast";
import type { InlineTagPart } from "../inline-tags";
import type { JourneyMap } from "../maps/types";
import type { ArchivePagination } from "../ui/archive-pagination";
export interface Heading {
  id: string;
  text: string;
  parts?: InlineTagPart[];
  depth: number;
  trail: string[];
}
export interface Note {
  id: string;
  slug: string;
  source: string;
  route: string;
  url: string;
  title: string;
  aliases: string[];
  tags: string[];
  tagMentions: string[];
  // Build-time metadata only; discovery resources serialize explicit projections.
  properties: Record<string, unknown>;
  publish: true;
  unlisted: boolean;
  kind: "landing" | "directory" | "article";
  isDirectoryIndex: boolean;
  date: string;
  updated: string;
  description: string;
  summary: string;
  comments: boolean;
  reviewed: string;
  reviewAfter: string;
  staleAfter?: number;
  stale?: boolean;
  body: string;
  tree: Root;
  headings: Heading[];
  blocks: Map<string, number>;
  links: string[];
  html: string;
  plainText: string;
  readingText: string;
}
export interface Diagnostic {
  source: string;
  code: string;
  message: string;
}
interface AssetLocation {
  source: string;
  output: string;
  url: string;
}
export interface DrawingAsset extends AssetLocation {
  kind: "excalidraw";
  content: string;
}
export type Asset = (AssetLocation & { kind?: "media" }) | DrawingAsset;
export interface DirectoryMeta {
  path: string;
  title: string;
  moc?: { source: string; url: string; title: string };
}
export interface Snapshot {
  notes: Note[];
  listed: Note[];
  directories: DirectoryMeta[];
  archive: ArchivePagination;
  assets: Asset[];
  diagnostics: Diagnostic[];
  contentCommit: string;
  journey: JourneyMap;
}
