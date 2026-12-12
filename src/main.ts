import "./style.css";
import { loadNative } from "./core/native.ts";
import { App } from "./ui/app.ts";

await loadNative();
new App().start();
