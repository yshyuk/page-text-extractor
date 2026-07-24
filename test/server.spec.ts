import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// PORT=0으로 임의 포트에 띄운다. 실제 네트워크로 나가지 않고(SSRF 케이스는 validate.ts
// 단계에서 걸러진다) 이 프로세스 안에서만 서버를 기동/종료하므로 hermetic하다.
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  process.env.PORT = "0";
  const mod = await import("../src/server");
  server = mod.server;
  await new Promise<void>((resolve, reject) => {
    if (server.listening) {
      resolve();
      return;
    }
    server.once("listening", () => resolve());
    server.once("error", reject);
  });
  const addr = server.address();
  const port = addr && typeof addr === "object" ? addr.port : 8787;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("server", () => {
  it("GET /api/health returns ok", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("serves static index page", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<!doctype html>");
  });

  it("POST /api/extract rejects invalid JSON body", async () => {
    const res = await fetch(`${baseUrl}/api/extract`, {
      method: "POST",
      body: "not json",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("INVALID_URL");
    expect(body.error.message).toBe("올바른 웹 주소를 입력해주세요");
  });

  it("POST /api/extract rejects missing url field", async () => {
    const res = await fetch(`${baseUrl}/api/extract`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("POST /api/extract rejects SSRF targets", async () => {
    const res = await fetch(`${baseUrl}/api/extract`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "http://169.254.169.254/" }),
    });
    expect(res.status).toBe(400);
  });

  it("GET /api/extract is not allowed", async () => {
    const res = await fetch(`${baseUrl}/api/extract`);
    expect(res.status).toBe(405);
  });
});
