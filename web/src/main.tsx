import { createRoot } from "react-dom/client";
import App from "./App";
import { installPreloadErrorReload } from "./lib/reloadOnPreloadError";
import { initPointerCapability } from "./lib/pointerCapability";
import { installLinkTokenHandling } from "./lib/linkToken";
import { initAppInstall } from "./lib/installPrompt";
import "./fonts.css";
import "./app.css";

// First, so nothing that reads the address sees a reset or invitation token.
installLinkTokenHandling();
installPreloadErrorReload();
// Before render, so the first paint already knows whether hover reveals apply.
initPointerCapability();
// Before render: a page loaded inside Silo Books installs as Silo Books.
initAppInstall();

const root = document.getElementById("root");
if (root === null) throw new Error("Root element #root not found");
createRoot(root).render(<App />);
