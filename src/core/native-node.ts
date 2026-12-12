import { readFileSync } from "node:fs";
import { loadNative } from "./native.ts";

/** Loads the compiled engine in Node, where it cannot be fetched: for the tests and scripts. */
await loadNative(readFileSync(new URL("../native/tokihodoki_engine_bg.wasm", import.meta.url)));
