import { createRoot } from "react-dom/client";
import App from "./App";
import { installPreloadErrorReload } from "./lib/reloadOnPreloadError";
import { initPointerCapability } from "./lib/pointerCapability";
import { installLinkTokenHandling } from "./lib/linkToken";
import { initMusicAppInstall } from "./lib/music/installPrompt";
import "./fonts.css";
import "./app.css";

// First, so nothing that reads the address sees a reset or invitation token.
installLinkTokenHandling();
installPreloadErrorReload();
// Before render, so the first paint already knows whether hover reveals apply.
initPointerCapability();
// Before render: a page loaded inside Silo Music installs as Silo Music.
initMusicAppInstall();

const root = document.getElementById("root");
if (root === null) throw new Error("Root element #root not found");
createRoot(root).render(<App />);
