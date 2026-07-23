import { describe, expect, it } from "vitest";
import { ExtractError } from "../src/errors";
import { validateTargetUrl } from "../src/validate";

const expectRejected = (input: string) => {
  try {
    validateTargetUrl(input);
    expect.unreachable(`should reject: ${input}`);
  } catch (e) {
    expect(e).toBeInstanceOf(ExtractError);
    expect((e as ExtractError).status).toBe(400);
    expect((e as ExtractError).code).toBe("INVALID_URL");
  }
};

describe("validateTargetUrl", () => {
  it("accepts normal http/https URLs", () => {
    expect(validateTargetUrl("https://blog.naver.com/foo/123").hostname).toBe("blog.naver.com");
    expect(validateTargetUrl("http://example.com/a?b=c").protocol).toBe("http:");
    expect(validateTargetUrl("  https://example.com  ").hostname).toBe("example.com");
  });

  it("rejects malformed input and non-http schemes", () => {
    expectRejected("not a url");
    expectRejected("ftp://example.com/");
    expectRejected("file:///etc/passwd");
    expectRejected("javascript:alert(1)");
  });

  it("rejects localhost and internal hostnames", () => {
    expectRejected("http://localhost/");
    expectRejected("http://localhost:8080/x");
    expectRejected("http://foo.localhost/");
    expectRejected("http://router.local/");
    expectRejected("http://service.internal/");
  });

  it("rejects private/reserved IPv4 ranges", () => {
    expectRejected("http://127.0.0.1/");
    expectRejected("http://10.0.0.1/");
    expectRejected("http://172.16.0.1/");
    expectRejected("http://172.31.255.255/");
    expectRejected("http://192.168.0.1/");
    expectRejected("http://169.254.169.254/latest/meta-data");
    expectRejected("http://100.64.0.1/");
    expectRejected("http://0.0.0.0/");
    expectRejected("http://224.0.0.1/");
  });

  it("allows public IPv4", () => {
    expect(validateTargetUrl("http://93.184.216.34/").hostname).toBe("93.184.216.34");
    expect(validateTargetUrl("http://172.32.0.1/").hostname).toBe("172.32.0.1");
  });

  it("rejects IPv6 literals entirely", () => {
    expectRejected("http://[::1]/");
    expectRejected("http://[fd00::1]/");
    expectRejected("http://[2606:4700::1111]/");
  });

  it("rejects hostnames with trailing dots regardless of count (FQDN root-dot bypass)", () => {
    expectRejected("http://127.0.0.1./");
    expectRejected("http://127.0.0.1../");
    expectRejected("http://localhost./");
    expectRejected("http://localhost../");
  });
});
