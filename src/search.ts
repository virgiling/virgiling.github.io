import { Index } from "flexsearch";
import {
  parseQuery,
  prepareRecord,
  searchRecords,
} from "./runtime/search-query";
export interface SearchRecord {
  id: string;
  url: string;
  title: string;
  aliases: string[];
  summary: string;
  tags: string[];
  tagMentions?: string[];
  text?: string;
}
export interface SearchMetaPayload {
  version: 2;
  records: Omit<SearchRecord, "text">[];
  title: Record<string, string>;
}
export interface SearchBodyPayload {
  version: 2;
  body: Record<string, string>;
}
export interface SearchBundlePayload extends SearchMetaPayload {
  body: Record<string, string>;
}
export const normalize = (s: string) =>
  s.normalize("NFKC").toLocaleLowerCase("zh-CN");
export function encode(value: string) {
  const tokens: string[] = [];
  for (const word of normalize(value).match(
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[\p{L}\p{N}]+/gu,
  ) || []) {
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word)) {
      const chars = [...word];
      tokens.push(...chars);
      for (let i = 0; i < chars.length - 1; i++)
        tokens.push(chars[i] + chars[i + 1]);
    } else tokens.push(word);
  }
  return tokens;
}
const makeIndex = () =>
  new Index({ encode, tokenize: "forward", resolution: 9 });

export async function exportSearchChunks(
  records: SearchRecord[],
): Promise<{ meta: SearchMetaPayload; body: SearchBodyPayload }> {
  const title = makeIndex(),
    body = makeIndex();
  records.forEach((record, index) => {
    title.add(index, record.title + " " + record.aliases.join(" "));
    body.add(index, record.text || record.summary);
  });
  const titleData: Record<string, string> = {},
    bodyData: Record<string, string> = {};
  await Promise.resolve(
    title.export((key, value) => {
      titleData[key] = value;
    }),
  );
  await Promise.resolve(
    body.export((key, value) => {
      bodyData[key] = value;
    }),
  );
  return {
    meta: {
      version: 2,
      records: records.map(({ text, ...record }) => record),
      title: titleData,
    },
    body: {
      version: 2,
      body: bodyData,
    },
  };
}

export async function exportSearch(
  records: SearchRecord[],
): Promise<SearchBundlePayload> {
  const { meta, body } = await exportSearchChunks(records);
  return { ...meta, body: body.body };
}

export function createSearchEngine(meta: SearchMetaPayload) {
  if (meta.version !== 2) throw new Error("Unsupported search version");
  const title = makeIndex();
  let body: Index | undefined;
  const records = meta.records.map(prepareRecord);
  const indexById = new Map(records.map((record, i) => [record.id, i]));
  for (const [key, value] of Object.entries(meta.title))
    title.import(key, value);
  return {
    hasBody: () => Boolean(body),
    loadBody(payload: SearchBodyPayload) {
      if (payload.version !== 2) throw new Error("Unsupported search version");
      if (body) return;
      const next = makeIndex();
      for (const [key, value] of Object.entries(payload.body))
        next.import(key, value);
      body = next;
    },
    search(value: string, options: { emptyLimit?: number } = {}) {
      const query = parseQuery(value),
        scores = new Map<number, number>();
      let candidates: Set<number> | undefined;
      for (const term of query.text) {
        const titleHits = title
          .search(term, { limit: records.length })
          .map(Number);
        const bodyHits = body
          ? body.search(term, { limit: records.length }).map(Number)
          : [];
        const termScores = new Map<number, number>();
        titleHits.forEach((docId, rank) => {
          if (!termScores.has(docId)) termScores.set(docId, rank);
        });
        bodyHits.forEach((docId, rank) => {
          if (!termScores.has(docId))
            termScores.set(docId, records.length + rank);
        });
        const matches = new Set(termScores.keys());
        for (const [docId, score] of termScores)
          scores.set(docId, (scores.get(docId) || 0) + score);
        candidates = candidates
          ? new Set([...candidates].filter((docId) => matches.has(docId)))
          : matches;
      }
      const limit =
        !query.text.length && !query.tags.length
          ? (options.emptyLimit ?? 12)
          : 100;
      return searchRecords(records, query.tags.map((t) => "#" + t).join(" "))
        .filter((r: SearchRecord) => {
          if (!candidates) return true;
          const docId = indexById.get(r.id);
          return docId !== undefined && candidates.has(docId);
        })
        .sort(
          (a: SearchRecord, b: SearchRecord) =>
            (scores.get(indexById.get(a.id) ?? -1) || 0) -
            (scores.get(indexById.get(b.id) ?? -1) || 0),
        )
        .slice(0, limit);
    },
  };
}

export function importSearch(data: SearchBundlePayload) {
  const engine = createSearchEngine(data);
  engine.loadBody({ version: data.version, body: data.body });
  return (value: string) => engine.search(value);
}
