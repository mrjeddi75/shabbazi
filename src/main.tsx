import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// سرویس‌ورکر فقط در نسخه‌ی production؛ در dev باعث کش‌شدن HMR می‌شود
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      /* آفلاین‌سازی اختیاری است؛ نبود آن نباید اپ را بشکند */
    });
  });
}
