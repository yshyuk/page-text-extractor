import { describe, expect, it } from "vitest";
import { ExtractError } from "../src/errors";
import { fetchHtml } from "../src/fetchPage";

const htmlResponse = (body: string, init: ResponseInit = {}) =>
  new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8" },
    ...init,
  });

const expectError = async (p: Promise<unknown>, code: string, status: number) => {
  try {
    await p;
    expect.unreachable();
  } catch (e) {
    expect(e).toBeInstanceOf(ExtractError);
    expect((e as ExtractError).code).toBe(code);
    expect((e as ExtractError).status).toBe(status);
  }
};

describe("fetchHtml", () => {
  it("returns HTML body on success", async () => {
    const mockFetch = (async () => htmlResponse("<html>ok</html>")) as typeof fetch;
    expect(await fetchHtml(new URL("https://example.com/"), mockFetch)).toBe("<html>ok</html>");
  });

  it("rejects non-HTML content types with 415", async () => {
    const mockFetch = (async () =>
      new Response("%PDF-1.4", { headers: { "content-type": "application/pdf" } })) as typeof fetch;
    await expectError(
      fetchHtml(new URL("https://example.com/doc.pdf"), mockFetch),
      "UNSUPPORTED_CONTENT",
      415,
    );
  });

  it("follows redirects but re-validates each target", async () => {
    const seen: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      seen.push(u);
      if (u === "https://example.com/a") {
        return new Response(null, { status: 302, headers: { location: "https://example.com/b" } });
      }
      return htmlResponse("<html>final</html>");
    }) as typeof fetch;
    expect(await fetchHtml(new URL("https://example.com/a"), mockFetch)).toBe("<html>final</html>");
    expect(seen).toEqual(["https://example.com/a", "https://example.com/b"]);
  });

  it("rejects redirects to private addresses", async () => {
    const mockFetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest" },
      })) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/a"), mockFetch), "INVALID_URL", 400);
  });

  it("rejects upstream errors with 502", async () => {
    const mockFetch = (async () => new Response("nope", { status: 500 })) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });

  it("rejects network failures with 502", async () => {
    const mockFetch = (async () => {
      throw new TypeError("network error");
    }) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });

  it("rejects bodies over 5MB with 502", async () => {
    const big = "a".repeat(6 * 1024 * 1024);
    const mockFetch = (async () => htmlResponse(big)) as typeof fetch;
    await expectError(fetchHtml(new URL("https://example.com/"), mockFetch), "FETCH_FAILED", 502);
  });
});
