import "./style.css";
import { loadNative } from "./core/native.ts";
import { App } from "./ui/app.ts";
import { showError, watchErrors } from "./ui/error-notice.ts";

const app = new App();
watchErrors(() => app.boardLink());
try {
  await loadNative();
  app.start();
} catch (error) {
  showError(error, location.href);
}
