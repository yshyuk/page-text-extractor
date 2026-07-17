import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("worker", () => {
  it("GET /api/health returns ok", async () => {
    const res = await SELF.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("serves static index page", async () => {
    const res = await SELF.fetch("https://example.com/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<!doctype html>");
  });

  it("POST /api/extract rejects invalid JSON body", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      body: "not json",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("INVALID_URL");
    expect(body.error.message).toBe("올바른 웹 주소를 입력해주세요");
  });

  it("POST /api/extract rejects missing url field", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("POST /api/extract rejects SSRF targets", async () => {
    const res = await SELF.fetch("https://example.com/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "http://169.254.169.254/" }),
    });
    expect(res.status).toBe(400);
  });

  it("GET /api/extract is not allowed", async () => {
    const res = await SELF.fetch("https://example.com/api/extract");
    expect(res.status).toBe(405);
  });
});
