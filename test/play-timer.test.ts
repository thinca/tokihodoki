import { describe, expect, it } from "vitest";
import { PlayTimer, formatDuration } from "../src/ui/play-timer.ts";

describe("PlayTimer", () => {
  it("counts only while running", () => {
    const timer = new PlayTimer();
    timer.resume(1000);
    timer.pause(4000);
    expect(timer.elapsedMs(10000)).toBe(3000);
    timer.resume(10000);
    expect(timer.elapsedMs(12000)).toBe(5000);
  });

  it("stops for good once finished", () => {
    const timer = new PlayTimer();
    timer.resume(0);
    timer.finish(5000);
    timer.resume(6000);
    expect(timer.elapsedMs(9000)).toBe(5000);
    expect(timer.save(9000)).toEqual({ elapsedMs: 5000, finished: true });
  });

  it("continues from a saved time", () => {
    const timer = new PlayTimer({ elapsedMs: 7000, finished: false });
    timer.resume(100);
    expect(timer.elapsedMs(1100)).toBe(8000);
  });
});

describe("formatDuration", () => {
  it("shows hours only when needed", () => {
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
  });
});
