import type { ExtractResult } from "./blocks";
import { extractGeneric } from "./extractors/generic";
import { matchNaverBlog, parseNaverPost, postViewUrl } from "./extractors/naver";
import { fetchHtml, type FetchFn } from "./fetchPage";
import { validateTargetUrl } from "./validate";

export type ExtractResponse = ExtractResult & { source: string };

export async function extractFromUrl(
  input: string,
  fetchFn: FetchFn = fetch,
): Promise<ExtractResponse> {
  const url = validateTargetUrl(input);

  const naver = matchNaverBlog(url);
  if (naver) {
    const html = await fetchHtml(new URL(postViewUrl(naver)), fetchFn);
    return { ...parseNaverPost(html), source: url.hostname };
  }

  const html = await fetchHtml(url, fetchFn);
  return { ...extractGeneric(html, url.toString()), source: url.hostname };
}
