/// <reference types="vitest/config" />
import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";

/** The commit built, for reports to name the code that a board or a hint was shown by. */
function builtVersion(): string {
  try {
    return execFileSync("git", ["describe", "--always", "--abbrev=40", "--exclude=*", "--dirty"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(builtVersion()),
  },
  test: {
    setupFiles: ["src/core/native-node.ts"],
  },
});
