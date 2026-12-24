import { afterEach, describe, expect, it, vi } from "vitest";
import { recordFormOf, sendRecord } from "../src/ui/record-form.ts";

const LINK = "https://docs.google.com/forms/d/e/1FAIpQL_abc-1/viewform?usp=pp_url&entry.123456=URL";

describe("the form for solving records", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is found from its pre-filled link", () => {
    expect(recordFormOf(LINK)).toEqual({ action: "https://docs.google.com/forms/d/e/1FAIpQL_abc-1/formResponse", field: "entry.123456" });
  });

  it("is absent unless configured", () => {
    expect(recordFormOf(undefined)).toBeNull();
    expect(recordFormOf("")).toBeNull();
  });

  it.each([
    LINK.replace("&entry.123456=URL", ""),
    `${LINK}&entry.7=other`,
    LINK.replace("docs.google.com", "example.com"),
    LINK.replace("/d/e/1FAIpQL_abc-1/viewform", "/d/1abc/edit"),
    "https://forms.gle/abc",
    "abc",
  ])("is not taken from %s", (link) => {
    expect(() => recordFormOf(link)).toThrow();
  });

  it("gets the link alone, without cookies or the page it comes from", async () => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response());
    vi.stubGlobal("fetch", fetched);
    const link = "https://example.com/?slither/5/5/cbcbcddad#2p2J";
    await sendRecord(recordFormOf(LINK)!, link);
    const [url, init] = fetched.mock.calls[0];
    expect(url).toMatch(/\/formResponse$/);
    expect([...(init.body as URLSearchParams)]).toEqual([["entry.123456", link]]);
    expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
  });

  it("does not trouble the player when it cannot be reached", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(sendRecord(recordFormOf(LINK)!, "x")).resolves.toBeUndefined();
  });
});
