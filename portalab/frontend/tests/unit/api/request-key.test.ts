import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestKey } from "../../../src/api/requestKey";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("a request's key (issue 604)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is a random UUID, even where crypto.randomUUID is missing (a portal over plain HTTP)", () => {
    expect(requestKey()).toMatch(UUID);
    vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => bytes.fill(7) });
    expect(requestKey()).toMatch(UUID);
    vi.stubGlobal("crypto", undefined);
    const one = requestKey();
    expect(one).toMatch(UUID);
    expect(requestKey()).not.toBe(one);
  });

  it("is the only place that calls crypto.randomUUID", () => {
    const callers = sources(join(__dirname, "../../../src")).filter(
      (path) => !path.endsWith("requestKey.ts") && /crypto\??\.randomUUID/.test(readFileSync(path, "utf8")),
    );
    expect(callers).toEqual([]);
  });
});
