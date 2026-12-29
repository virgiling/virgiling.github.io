import {
  createSearchEngine,
  type SearchBodyPayload,
  type SearchMetaPayload,
} from "../search";
import { parseQuery } from "./search-query";

let metaLoad: Promise<ReturnType<typeof createSearchEngine>> | undefined;
let bodyLoad: Promise<boolean> | undefined;

self.onmessage = async (
  event: MessageEvent<{
    id: number;
    url: string;
    bodyUrl?: string;
    query: string;
  }>,
) => {
  const { id, url, bodyUrl, query } = event.data;
  try {
    metaLoad ??= fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error("Search unavailable");
        return r.json() as Promise<SearchMetaPayload>;
      })
      .then(createSearchEngine)
      .catch((error) => {
        metaLoad = undefined;
        throw error;
      });
    const engine = await metaLoad;
    const parsed = parseQuery(query);
    if (!parsed.text.length || engine.hasBody() || !bodyUrl) {
      self.postMessage({ id, records: engine.search(query) });
      return;
    }
    self.postMessage({ id, records: engine.search(query), partial: true });
    bodyLoad ??= fetch(bodyUrl)
      .then((r) => {
        if (!r.ok) throw new Error("Search body unavailable");
        return r.json() as Promise<SearchBodyPayload>;
      })
      .then((payload) => {
        engine.loadBody(payload);
        return true;
      })
      .catch(() => {
        bodyLoad = undefined;
        return false;
      });
    await bodyLoad;
    self.postMessage({ id, records: engine.search(query), partial: false });
  } catch {
    self.postMessage({ id, error: "搜索暂时不可用，请重试。" });
  }
};
