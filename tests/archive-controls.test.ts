import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { buildArchivePagination } from '../src/ui/archive-pagination';
import { mapDirectoryMocs } from '../src/content/directory-moc';
import type { CatalogNote } from '../src/ui/types';
import { url } from '../src/site.config';
import { renderComponent } from './helpers/render-astro';

const doc = (html: string) => parseHTML(`<html><body>${html}</body></html>`).document;
const note = (source: string): CatalogNote => ({ source, slug: source, url: url(source.replace(/\.md$/, '')), title: source, summary: 'Summary', tags: [], date: '', updated: '', kind: 'article', publish: true, unlisted: false });

test('archive omits the root frame and counts only represented cards and mapped MoCs', async () => {
  const notes = [note('06-story/a.md'), note('story-toc.md'), { ...note('link.md'), tags: ['excluded'] }, note('orphan-toc.md')];
  const directories = mapDirectoryMocs(notes.map(n => ({ ...n, publish: true, unlisted: false })), [{ path: '06-story', title: '个人随笔' }]);
  const pagination = buildArchivePagination(notes, { directories });
  assert.deepEqual(pagination.pages.map(p => p.root.path), ['06-story']);
  assert.equal(pagination.pages[0].root.moc?.source, 'story-toc.md');
  const page = doc(await renderComponent('Archive', { notes, pagination, config: { directories } }));
  assert.equal(page.querySelector('[data-folder-root=""]'), null);
  assert.equal(page.querySelector('[data-note="link.md"],[data-note="orphan-toc.md"]'), null);
  assert.equal(page.querySelector('[data-directory-moc]')?.getAttribute('href'), url('story-toc'));
  assert.equal(page.querySelector('.archive-count'), null);
  assert.equal(page.querySelector('.eyebrow'), null);
  const chip = page.querySelector('.archive-directories a')!;
  assert.equal(chip.querySelector('.archive-directory-name')?.textContent, '个人随笔');
  assert.equal(chip.querySelector('.archive-directory-count')?.textContent?.trim(), '1 篇');
  assert.match(chip.querySelector('.archive-directory-count')?.getAttribute('aria-label') || '', /1 篇文章.*1 份导读/);
  assert.ok(chip.hasAttribute('data-control-motion'));
  assert.ok(page.querySelector('.folder-heading-link[data-control-motion]'));
});

test('archive has one pager above its frame, not a duplicate footer pager or a page-number window', async () => {
  const notes = Array.from({ length: 53 }, (_, i) => note(`folder/${i}.md`));
  const pagination = buildArchivePagination(notes, { pageSize: 20 });
  const html = await renderComponent('Archive', { notes, pagination, pageIndex: 1 });
  const page = doc(html);
  assert.equal(page.querySelectorAll('.archive-pagination').length, 1);
  assert.ok(html.indexOf('class="archive-pagination"') < html.indexOf('class="folder-tree"'));
  assert.equal(page.querySelectorAll('.archive-pagination a').length, 4);
  assert.equal(page.querySelector('.archive-pagination [aria-current="page"]')?.textContent?.trim(), '2 / 3');
  assert.equal(page.querySelector('.archive-pagination [rel="prev"]')?.getAttribute('href'), url('articles'));
  assert.equal(page.querySelector('.archive-pagination [rel="next"]')?.getAttribute('href'), url('articles/3'));
  assert.equal(page.querySelectorAll('.archive-pagination a[data-control-motion]').length, 4);
});

test('compact pagination has native first/previous/next/last links and inert boundary controls', async () => {
  for (const index of [0, 5, 9]) {
    const page = doc(await renderComponent('ArchivePagination', { index, total: 10 }));
    const first = page.querySelector('[aria-label="第一页"]')!;
    const previous = page.querySelector('[aria-label="上一页"]')!;
    const next = page.querySelector('[aria-label="下一页"]')!;
    const last = page.querySelector('[aria-label="最后一页"]')!;
    assert.equal(page.querySelectorAll('.archive-pagination > *').length, 5);
    assert.equal(first.getAttribute('href'), index === 0 ? null : url('articles'));
    assert.equal(last.getAttribute('href'), index === 9 ? null : url('articles/10'));
    for (const control of index === 0 ? [first, previous] : index === 9 ? [next, last] : []) {
      assert.equal(control.getAttribute('aria-disabled'), 'true');
      assert.equal(control.tagName, 'SPAN');
      assert.equal(control.hasAttribute('data-control-motion'), false);
      assert.equal(control.hasAttribute('tabindex'), false);
    }
    assert.equal(page.querySelector('[aria-current="page"]')?.getAttribute('aria-label'), `第 ${index + 1} 页，共 10 页`);
  }
  assert.equal(doc(await renderComponent('ArchivePagination', { index: 0, total: 1 })).querySelector('nav'), null);
});

test('archive groups flat multi-topic leaf folders by primary tag without duplicating notes', async () => {
  const tagged = (name: string, tags: string[]): CatalogNote => ({
    ...note(`04-archive/${name}.md`),
    tags,
    date: '2026-01-01',
  });
  const notes: CatalogNote[] = [
    tagged('a1', ['竞赛/XCPC']),
    tagged('a2', ['竞赛/XCPC']),
    tagged('a3', ['竞赛/XCPC', '平台/Linux']),
    tagged('a4', ['竞赛/XCPC']),
    tagged('b1', ['研究/机器学习']),
    tagged('b2', ['研究/机器学习']),
    tagged('b3', ['研究/机器学习']),
    tagged('c1', ['工具/Obsidian']),
    tagged('c2', ['工具/Obsidian']),
    tagged('u1', []),
  ];
  const pagination = buildArchivePagination(notes, {
    pageSize: 6,
    directories: [{ path: '04-archive', title: '归档文档' }],
  });
  assert.equal(pagination.pages.length, 2);
  assert.deepEqual(
    pagination.directories.map((d) => d.path),
    ['04-archive'],
    'virtual tag drawers must not enter filesystem directory index',
  );
  const page0 = doc(await renderComponent('Archive', { notes, pagination, pageIndex: 0 }));
  const page1 = doc(await renderComponent('Archive', { notes, pagination, pageIndex: 1 }));
  const seen = [
    ...[...page0.querySelectorAll('[data-note]')].map((n) => n.getAttribute('data-note')),
    ...[...page1.querySelectorAll('[data-note]')].map((n) => n.getAttribute('data-note')),
  ];
  assert.equal(seen.length, 10);
  assert.equal(new Set(seen).size, 10);
  const groups0 = [...page0.querySelectorAll('.folder-tag-group')].map((g) => g.getAttribute('data-tag-group'));
  assert.deepEqual(groups0, ['竞赛/XCPC', '研究/机器学习']);
  const groups1 = [...page1.querySelectorAll('.folder-tag-group')].map((g) => g.getAttribute('data-tag-group'));
  assert.deepEqual(groups1, ['研究/机器学习', '工具/Obsidian', '']);
});

test('archive keeps course and indexed topic folders intact even past the 10-article threshold', async () => {
  const courseNotes: CatalogNote[] = [
    ...Array.from({ length: 6 }, (_, i) => ({
      ...note(`01-courses/CS144/lab${i}.md`),
      tags: ['研究/计算机网络'],
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      ...note(`01-courses/CS144/env${i}.md`),
      tags: ['运维/环境配置'],
    })),
    { ...note('01-courses/CS144/index.md'), isDirectoryIndex: true, title: 'CS144' },
  ];
  const pagination = buildArchivePagination(courseNotes, {
    pageSize: 6,
    directories: [{ path: '01-courses', title: '公开课实验' }, { path: '01-courses/CS144', title: 'CS144' }],
  });
  const p0 = doc(await renderComponent('Archive', { notes: courseNotes, pagination, pageIndex: 0 }));
  const p1 = doc(await renderComponent('Archive', { notes: courseNotes, pagination, pageIndex: 1 }));
  assert.equal(p0.querySelectorAll('.folder-tag-group').length, 0);
  assert.equal(p1.querySelectorAll('.folder-tag-group').length, 0);
  assert.equal(p0.querySelectorAll('[data-directory-index]').length, 1);
  assert.equal(p1.querySelectorAll('[data-directory-index]').length, 0);
});

test('archive orders real subdirectories before primary-tag drawers for remaining direct notes', async () => {
  const notes: CatalogNote[] = [
    { ...note('04-archive/SAT/index.md'), isDirectoryIndex: true, title: 'SAT 求解器' },
    { ...note('04-archive/SAT/s1.md'), tags: ['研究/SAT'] },
    ...Array.from({ length: 6 }, (_, i) => ({ ...note(`04-archive/x${i}.md`), tags: ['竞赛/XCPC'] })),
    ...Array.from({ length: 4 }, (_, i) => ({ ...note(`04-archive/m${i}.md`), tags: ['研究/机器学习'] })),
  ];
  const pagination = buildArchivePagination(notes, {
    pageSize: 20,
    directories: [{ path: '04-archive', title: '归档文档' }, { path: '04-archive/SAT', title: 'SAT 求解器' }],
  });
  const page = doc(await renderComponent('Archive', { notes, pagination, pageIndex: 0 }));
  const subframes = [...page.querySelectorAll('.folder-subframe')];
  assert.equal(subframes[0].getAttribute('data-folder-path'), '04-archive/SAT');
  assert.equal(subframes[1].getAttribute('data-tag-group'), '竞赛/XCPC');
  assert.equal(subframes[2].getAttribute('data-tag-group'), '研究/机器学习');
});
