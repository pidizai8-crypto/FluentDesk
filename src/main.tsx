import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { isMac } from "./utils/platform";
import "./styles/fluent.css";

document.documentElement.dataset.platform = isMac ? "macos" : "windows";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
