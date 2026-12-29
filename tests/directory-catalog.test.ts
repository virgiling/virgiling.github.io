import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { buildSnapshot } from "../src/content/snapshot";
import { buildArchivePagination } from "../src/ui/archive-pagination";
import {
  directoryCatalog,
  catalogPreviewNotes,
  isSequentialDirectory,
} from "../src/ui/directory-catalog";
import { seriesNavigation } from "../src/ui/series";
import { renderComponent } from "./helpers/render-astro";
import { siteConfig, url } from "../src/site.config";
import type { CatalogNote } from "../src/ui/types";

const doc = (html: string) =>
  parseHTML(`<html><body>${html}</body></html>`).document;

const makeNote = (
  source: string,
  extra: Partial<CatalogNote> = {},
): CatalogNote => ({
  slug: source,
  source,
  url: url(source.replace(/(?:\/index)?\.md$/i, (m) => (m === "/index.md" ? "/" : ""))),
  title: source,
  summary: "Summary",
  tags: [],
  date: "2026-01-01",
  updated: "2026-01-01",
  kind: source.endsWith("/index.md") ? "directory" : "article",
  isDirectoryIndex: source.endsWith("/index.md"),
  publish: true,
  unlisted: false,
  ...extra,
});

test("MoC directory catalog renders recursive groups, respects D boundary, sorts per folder and keeps graph links clean", async () => {
  const storyMoc = makeNote("story-toc.md", { title: "故事小记" });
  const pages: CatalogNote[] = [
    storyMoc,
    makeNote("06-story/2025_conclusion.md", { title: "2025 总结", date: "2025-12-31" }),
    makeNote("06-story/graduate.md", { title: "再见", date: "2026-06-24" }),
    makeNote("06-story/01-Japan/00-Osaka-02.md", { title: "大阪 Day2", date: "2026-06-09" }),
    makeNote("06-story/01-Japan/00-Osaka-01.md", { title: "大阪 Day1", date: "2026-06-09" }),
    makeNote("06-story/01-Japan/00-Osaka-03.md", {
      title: "隐藏草稿",
      date: "2026-06-10",
      unlisted: true,
    }),
  ];
  const directories = [
    {
      path: "06-story",
      title: "个人随笔",
      moc: { source: storyMoc.source, url: storyMoc.url, title: storyMoc.title },
    },
  ];
  const archive = buildArchivePagination(pages, { directories });
  const model = directoryCatalog(
    { ...storyMoc, headings: [{ id: "directory-catalog", text: "Existing", depth: 2, trail: ["Existing"] }], links: [] },
    pages,
    directories,
    archive.directories,
  )!;
  assert.equal(model.totalCount, 4);
  assert.equal(model.heading.id, "directory-catalog-2");
  assert.equal(model.collapseSection, false);
  // Root 06-story is reverse-chronological; 2025_conclusion does not falsely trigger sequential mode.
  assert.deepEqual(
    model.items.map((n) => n.source),
    ["06-story/graduate.md", "06-story/2025_conclusion.md"],
  );
  // Numeric-prefix series 01-Japan is ascending.
  assert.equal(model.children.length, 1);
  assert.equal(model.children[0].defaultOpen, true);
  assert.deepEqual(
    model.children[0].items.map((n) => n.source),
    ["06-story/01-Japan/00-Osaka-01.md", "06-story/01-Japan/00-Osaka-02.md"],
  );
  assert.equal(catalogPreviewNotes(model).length, 4);
  assert.ok(!catalogPreviewNotes(model).some((n) => n.unlisted));

  const html = await renderComponent("DirectoryCatalog", { model });
  const rendered = doc(html);
  assert.equal(rendered.querySelector("h2")!.id, "directory-catalog-2");
  assert.equal(rendered.querySelectorAll("[data-preview]").length, 4);
  assert.equal(rendered.querySelector("details.catalog-group")!.hasAttribute("open"), true);
  assert.ok(!html.includes("隐藏草稿"));
});

test("travel itinerary groups same-day prefixed stops and marks stale tool notes", async () => {
  const storyMoc = makeNote("story-toc.md", { title: "故事小记" });
  const toolsMoc = makeNote("tools-toc.md", { title: "文具袋" });
  const pages: CatalogNote[] = [
    storyMoc,
    makeNote("06-story/01-Japan/00-Osaka-01.md", { title: "大阪 (Osaka)-Day1-出境", date: "2026-06-09" }),
    makeNote("06-story/01-Japan/00-Osaka-02.md", { title: "大阪 (Osaka)-Day1-梅田", date: "2026-06-09" }),
    toolsMoc,
    makeNote("03-tools/old-tool.md", { title: "旧配置", date: "2024-01-01", updated: "2024-01-01" }),
    makeNote("03-tools/tag-only.md", { title: "#工具/Obsidian", tags: ["工具/Obsidian"], date: "2026-12-01", updated: "2026-12-01" }),
  ];
  const dirs = [
    { path: "06-story", title: "个人随笔", moc: { source: storyMoc.source, url: storyMoc.url, title: storyMoc.title } },
    { path: "03-tools", title: "差生文具店", moc: { source: toolsMoc.source, url: toolsMoc.url, title: toolsMoc.title } },
  ];
  const storyModel = directoryCatalog({ ...storyMoc, headings: [], links: [] }, pages, dirs)!;
  assert.equal(storyModel.children[0].rows.length, 1);
  assert.equal(storyModel.children[0].rows[0].kind, "itinerary");
  const storyHtml = await renderComponent("DirectoryCatalog", { model: storyModel });
  const storyDoc = doc(storyHtml);
  assert.equal(storyDoc.querySelector(".catalog-itinerary-title")!.textContent, "大阪 (Osaka)-Day1");
  assert.deepEqual(
    [...storyDoc.querySelectorAll(".catalog-itinerary-stops a")].map((a) => a.textContent),
    ["出境", "梅田"],
  );
  assert.equal(
    storyDoc.querySelector(".catalog-itinerary-stops a")!.getAttribute("aria-label"),
    "大阪 (Osaka)-Day1-出境",
  );

  const toolsModel = directoryCatalog(
    { ...toolsMoc, headings: [], links: [] },
    pages,
    dirs,
    [],
    { config: siteConfig.freshness, asOf: "2026-12-29" },
  )!;
  const toolsDoc = doc(await renderComponent("DirectoryCatalog", { model: toolsModel }));
  assert.equal(toolsDoc.querySelectorAll(".catalog-stale").length, 1);
  const tagOnlyLink = [...toolsDoc.querySelectorAll(".catalog-item-title a")].find(
    (a) => a.getAttribute("href") === url("03-tools/tag-only"),
  );
  assert.ok(tagOnlyLink, "pure #tag note title must keep an independent article link");
});

test("subdirectory index pages fold automatically when prose already links most items, and stay open otherwise", async () => {
  const mitIndex = makeNote("01-courses/MITOS/index.md", { title: "MIT 6.S081" });
  const mitLabs = [
    makeNote("01-courses/MITOS/xv6-lab2.md", { date: "2024-01-03" }),
    makeNote("01-courses/MITOS/xv6-lab0.md", { date: "2024-01-01" }),
    makeNote("01-courses/MITOS/xv6-lab10.md", { date: "2024-01-03" }),
  ];
  const satIndex = makeNote("02-research/22-notes/SAT/index.md", { title: "SAT" });
  const satNotes = [
    makeNote("02-research/22-notes/SAT/a.md", { date: "2025-01-01" }),
    makeNote("02-research/22-notes/SAT/b.md", { date: "2025-01-02" }),
    makeNote("02-research/22-notes/SAT/c.md", { date: "2025-01-03" }),
  ];
  const all = [mitIndex, ...mitLabs, satIndex, ...satNotes];
  const dirs = [
    { path: "01-courses/MITOS", title: "MIT 6.S081" },
    { path: "02-research/22-notes/SAT", title: "SAT" },
  ];

  const mitModel = directoryCatalog(
    { ...mitIndex, headings: [{ id: "intro", text: "课程简介", depth: 1, trail: ["课程简介"] }], links: [] },
    all,
    dirs,
  )!;
  assert.equal(mitModel.collapseSection, false);
  assert.equal(mitModel.heading.depth, 1);
  assert.deepEqual(
    mitModel.items.map((n) => n.source),
    [
      "01-courses/MITOS/xv6-lab0.md",
      "01-courses/MITOS/xv6-lab2.md",
      "01-courses/MITOS/xv6-lab10.md",
    ],
  );

  const satModel = directoryCatalog(
    {
      ...satIndex,
      headings: [],
      links: ["02-research/22-notes/SAT/a.md", "02-research/22-notes/SAT/b.md"],
    },
    all,
    dirs,
  )!;
  assert.equal(satModel.collapseSection, true);
  assert.equal(satModel.totalCount, 3);
  const satHtml = await renderComponent("DirectoryCatalog", { model: satModel });
  const satDoc = doc(satHtml);
  assert.ok(satDoc.querySelector("details.catalog-fold:not([open])"));
  assert.equal(satDoc.querySelectorAll("[data-preview]").length, 3);
  assert.equal(isSequentialDirectory("02-research/12-papers", satNotes), false);
});

test("large multi-group MoC collapses child groups by default and links child index guides", async () => {
  const moc = makeNote("courses-toc.md", { title: "公开课实验" });
  const mitIndex = makeNote("01-courses/MITOS/index.md", { title: "MIT 6.S081" });
  const labs = Array.from({ length: 16 }, (_, i) =>
    makeNote(`01-courses/MITOS/lab${i}.md`, { date: `2025-01-${String(i + 1).padStart(2, "0")}` }),
  );
  const pages = [moc, mitIndex, ...labs];
  const dirs = [
    {
      path: "01-courses",
      title: "公开课实验",
      moc: { source: moc.source, url: moc.url, title: moc.title },
    },
    { path: "01-courses/MITOS", title: "MIT 6.S081" },
  ];
  const model = directoryCatalog(
    { ...moc, headings: [], links: [] },
    pages,
    dirs,
  )!;
  assert.equal(model.children[0].defaultOpen, false);
  assert.equal(model.children[0].index?.source, mitIndex.source);
  assert.equal(catalogPreviewNotes(model).length, 17);
  const rendered = doc(await renderComponent("DirectoryCatalog", { model }));
  assert.ok(rendered.querySelector("details.catalog-group:not([open])"));
  const summaryTitle = rendered.querySelector(".catalog-group-title")!;
  assert.equal(summaryTitle.querySelector("a"), null, "group title stays a pure expand toggle");
  const indexAnchor = rendered.querySelector(`a.catalog-guide-link[href="${mitIndex.url}"]`);
  assert.ok(indexAnchor);
  assert.equal(indexAnchor.getAttribute("data-preview"), mitIndex.slug);
});

test("series navigation omits duplicate MoC/link nav, reports reading position and uses matching MoC labels", () => {
  const storyMoc = makeNote("story-toc.md", { title: "故事小记" });
  const coursesMoc = makeNote("courses-toc.md", { title: "公开课实验" });
  const linkPage = makeNote("link.md", { title: "友链" });
  const mitIndex = makeNote("01-courses/MITOS/index.md", { title: "MIT 6.S081" });
  const lab0 = makeNote("01-courses/MITOS/lab0.md", { title: "Lab 0", date: "2024-01-01" });
  const lab1 = makeNote("01-courses/MITOS/lab1.md", { title: "Lab 1", date: "2024-01-02" });
  const story = makeNote("06-story/a.md", { title: "随笔" });
  const pages = [storyMoc, coursesMoc, linkPage, mitIndex, lab0, lab1, story];
  const dirs = [
    {
      path: "01-courses",
      title: "公开课实验",
      moc: { source: coursesMoc.source, url: coursesMoc.url, title: coursesMoc.title },
    },
    { path: "01-courses/MITOS", title: "MIT 6.S081" },
    {
      path: "06-story",
      title: "个人随笔",
      moc: { source: storyMoc.source, url: storyMoc.url, title: storyMoc.title },
    },
  ];
  const archive = buildArchivePagination(pages, {
    pageSize: 1,
    rootOrder: ["01-courses", "06-story"],
    directories: dirs,
  });

  assert.equal(seriesNavigation(storyMoc, pages, dirs, archive.directories, { hasCatalog: true }), undefined);
  const mocNav = seriesNavigation(storyMoc, pages, dirs, archive.directories)!;
  assert.equal(mocNav.previous, undefined);
  assert.equal(mocNav.next, undefined);
  assert.equal(mocNav.back.label, "个人随笔归档");
  assert.match(mocNav.back.url, /articles\/3#frame-folder-/);

  assert.equal(seriesNavigation(linkPage, pages, dirs, archive.directories), undefined);

  const lab1Nav = seriesNavigation(lab1, pages, dirs, archive.directories)!;
  assert.deepEqual(lab1Nav.position, { current: 2, total: 2 });

  const mitNav = seriesNavigation(mitIndex, pages, dirs, archive.directories)!;
  assert.equal(mitNav.back.label, "公开课实验");
  assert.equal(mitNav.back.url, coursesMoc.url);
});

test("buildSnapshot preserves Unicode/en-dash cross-note links instead of rewriting to 404", async () => {
  const root = await mkdtemp(join(tmpdir(), "notes-unicode-href-"));
  try {
    await mkdir(join(root, "04-archive/SAT"), { recursive: true });
    await writeFile(
      join(root, "04-archive/SAT/Davis–Putnam-Algo.md"),
      "---\npublish: true\ntitle: DP 算法\n---\n内容",
    );
    await writeFile(
      join(root, "04-archive/SAT/中文笔记.md"),
      "---\npublish: true\ntitle: 中文笔记\n---\n内容",
    );
    await writeFile(
      join(root, "04-archive/SAT/DPLL.md"),
      "---\npublish: true\ntitle: DPLL\n---\n[[Davis–Putnam-Algo|DP]] 和 [[中文笔记]]",
    );
    const snapshot = await buildSnapshot(root);
    const dpll = snapshot.listed.find((n) => n.source === "04-archive/SAT/DPLL.md")!;
    assert.ok(!dpll.html.includes('href="/404"'), "valid Unicode links must not degrade to /404");
    assert.match(dpll.html, /Davis(?:–|%E2%80%93)Putnam-Algo/);
    assert.match(dpll.html, /%E4%B8%AD%E6%96%87%E7%AC%94%E8%AE%B0|中文笔记/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("buildSnapshot resolves empty directory index links to their exact paginated archive page", async () => {
  const root = await mkdtemp(join(tmpdir(), "notes-empty-index-page-"));
  try {
    await mkdir(join(root, "01-courses"), { recursive: true });
    await mkdir(join(root, "04-archive"), { recursive: true });
    await mkdir(join(root, "00-empty"), { recursive: true });
    await writeFile(join(root, "01-courses/index.md"), "---\npublish: true\ntitle: 公开课\n---\n");
    await writeFile(join(root, "01-courses/a.md"), "---\npublish: true\n---\nA");
    await writeFile(join(root, "04-archive/index.md"), "---\npublish: true\ntitle: 归档\n---\n");
    await writeFile(join(root, "04-archive/old.md"), "---\npublish: true\n---\nOld");
    await writeFile(join(root, "00-empty/index.md"), "---\npublish: true\ntitle: 空目录\n---\n");
    await writeFile(
      join(root, "archive-toc.md"),
      "---\npublish: true\ntitle: 归档导读\n---\n[[04-archive/index|归档目录]] [[00-empty/index|空目录]]",
    );
    const snapshot = await buildSnapshot(root);
    const toc = snapshot.listed.find((n) => n.source === "archive-toc.md")!;
    assert.match(toc.html, /href="\/articles\/2#frame-folder-30342d61726368697665"/);
    assert.match(toc.html, /href="\/articles"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
