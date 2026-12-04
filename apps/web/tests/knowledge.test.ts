import { afterEach, describe, expect, it, vi } from "vitest";
import { knowledge } from "../src/lib/server/knowledge";
import { AppError } from "../src/lib/server/errors";

describe("knowledge client diagnostics and timeout handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("maps internal timeout to TIMEOUT and logs structured warning without token or query string", async () => {
    vi.stubEnv("KNOWLEDGE_API_TOKEN", "top-secret-knowledge-token");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: unknown, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(init.signal?.reason ?? new DOMException("Timed out", "TimeoutError"));
            });
          }),
      ),
    );

    await expect(
      knowledge("/v1/search?q=secret-user-query", {
        body: { query: "secret-body-question" },
        timeout: 20,
      }),
    ).rejects.toMatchObject({
      code: "TIMEOUT",
      status: 503,
      retryable: true,
    });

    expect(warn).toHaveBeenCalledTimes(1);
    const payload = String(warn.mock.calls[0][0]);
    const parsed = JSON.parse(payload);
    expect(parsed).toMatchObject({
      event: "knowledge_request_failed",
      path: "/v1/search",
      timeoutMs: 20,
      timedOut: true,
    });
    expect(typeof parsed.durationMs).toBe("number");
    expect(payload).not.toContain("top-secret-knowledge-token");
    expect(payload).not.toContain("secret-user-query");
    expect(payload).not.toContain("secret-body-question");
  });

  it("preserves KNOWLEDGE_UNAVAILABLE for non-timeout failures and strips query string in logs", async () => {
    vi.stubEnv("KNOWLEDGE_API_TOKEN", "top-secret-knowledge-token");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed: secret-internal-host");
      }),
    );

    await expect(
      knowledge("/v1/documents?q=private-query", { timeout: 5000 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "KNOWLEDGE_UNAVAILABLE" &&
        err.status === 503 &&
        err.retryable === true,
    );

    expect(warn).toHaveBeenCalledTimes(1);
    const payload = String(warn.mock.calls[0][0]);
    const parsed = JSON.parse(payload);
    expect(parsed).toMatchObject({
      event: "knowledge_request_failed",
      path: "/v1/documents",
      timedOut: false,
      errorName: "TypeError",
    });
    expect(payload).not.toContain("top-secret-knowledge-token");
    expect(payload).not.toContain("private-query");
    expect(payload).not.toContain("secret-internal-host");
  });

  it("logs structured warning for slow successful knowledge requests without leaking inputs", async () => {
    vi.stubEnv("KNOWLEDGE_API_TOKEN", "top-secret-knowledge-token");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => {
      const value = now;
      now += 2500;
      return value;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ sources: [], snapshotId: "s1", mode: "lexical", total: 0 })),
    );

    const result = await knowledge<{ total: number }>("/v1/search?debug=secret-param", {
      body: { query: "secret-question" },
      timeout: 30_000,
    });
    expect(result.total).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    const payload = String(warn.mock.calls[0][0]);
    const parsed = JSON.parse(payload);
    expect(parsed).toMatchObject({
      event: "knowledge_slow_request",
      path: "/v1/search",
      status: 200,
      durationMs: 2500,
      timeoutMs: 30_000,
    });
    expect(payload).not.toContain("top-secret-knowledge-token");
    expect(payload).not.toContain("secret-param");
    expect(payload).not.toContain("secret-question");
  });
});
