/**
 * Writes public/third-party-licenses.txt, the notices of what the built app carries from others:
 * the crates compiled into the engine, the Rust standard library and the samples from pzprjs.
 * To be run again when the dependencies in wasm/Cargo.lock change.
 *
 *   node scripts/third-party-licenses.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

interface Package {
  name: string;
  version: string;
  manifest_path: string;
}

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.`;

const notices = new Map<string, string[]>();
const add = (what: string, text: string) => notices.set(text, [...(notices.get(text) ?? []), what]);

add(
  "pzprjs (https://github.com/robx/pzprjs), of whose test data some of the sample puzzles come",
  `Copyright (c) 2011, 2014 Kobayashi, Daisuke (sabo2)\nCopyright (c) 2019 Vollmert, Robert and contibutors\n\n${MIT}`,
);
add("The Rust standard library (https://github.com/rust-lang/rust)", `Copyright (c) The Rust Project Contributors\n\n${MIT}`);
add("dlmalloc, in the Rust standard library (https://github.com/alexcrichton/dlmalloc-rs)", `Copyright (c) 2014 Alex Crichton\n\n${MIT}`);
add("hashbrown, in the Rust standard library (https://github.com/rust-lang/hashbrown)", `Copyright (c) 2016 Amanieu d'Antras\n\n${MIT}`);

const cargo = (...args: string[]) => execFileSync("cargo", args, { cwd: "wasm", encoding: "utf8" });
const linked = new Set(
  cargo("tree", "--edges", "normal,no-proc-macro", "--target", "wasm32-unknown-unknown", "--prefix", "none", "--format", "{p}")
    .split("\n")
    .map((line) => line.split(" ").slice(0, 2).join(" ")),
);
const { packages } = JSON.parse(cargo("metadata", "--format-version", "1")) as { packages: Package[] };
for (const { name, version, manifest_path } of packages) {
  if (!linked.has(`${name} v${version}`) || name === "tokihodoki-engine") continue;
  const texts = ["LICENSE-MIT", "LICENSE", "LICENSE-UNICODE"].map((file) => join(dirname(manifest_path), file)).filter(existsSync);
  if (texts.length === 0) throw new Error(`no license text in ${name}`);
  for (const text of texts) add(`${name} ${version}`, readFileSync(text, "utf8").trim());
}

const RULE = "-".repeat(78);
const parts = [...notices].map(([text, whats]) => `${whats.join("\n")}\n\n${text}\n`);
mkdirSync("public", { recursive: true });
writeFileSync("public/third-party-licenses.txt", `解きほどき includes the following works of others.\n\n${parts.map((part) => `${RULE}\n${part}`).join("\n")}`);
