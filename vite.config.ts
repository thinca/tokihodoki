/// <reference types="vitest/config" />
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  test: {
    setupFiles: ["src/core/native-node.ts"],
  },
});
