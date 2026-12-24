/// <reference types="vitest/config" />
import { execFileSync } from "node:child_process";
import { defineConfig, type Plugin } from "vite";
import { recordFormOf } from "./src/ui/record-form.ts";

/** The commit built, for reports to name the code that a board or a hint was shown by. */
function builtVersion(): string {
  try {
    return execFileSync("git", ["describe", "--always", "--abbrev=40", "--exclude=*", "--dirty"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** The image shown where the page is shared, which has to be told by its full address: left out unless `SITE_URL` tells where the page is served. */
function sharingImage(siteUrl: string | undefined): Plugin {
  const image = siteUrl && new URL("og-image.png", siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`).href;
  return {
    name: "sharing-image",
    transformIndexHtml: () => (image ? [{ tag: "meta", attrs: { property: "og:image", content: image }, injectTo: "head" }] : []),
  };
}

export default defineConfig({
  base: "./",
  plugins: [sharingImage(process.env.SITE_URL)],
  define: {
    __APP_VERSION__: JSON.stringify(builtVersion()),
    __RECORD_FORM__: JSON.stringify(recordFormOf(process.env.RECORD_FORM_URL)),
  },
  test: {
    setupFiles: ["src/core/native-node.ts"],
  },
});
