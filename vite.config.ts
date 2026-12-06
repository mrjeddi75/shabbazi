import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * دو حالت build:
 *  - پیش‌فرض (برای GitHub Pages): کد اسپلیت معمولی، کش بهتر و بار اول سبک‌تر
 *  - `npm run build:single`: یک فایل HTML مستقل برای پخش/دانلود آفلاین
 */
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === "single" ? [viteSingleFile()] : [])],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  // مسیرهای نسبی تا روی GitHub Pages در زیرمسیر /shabbazi/ هم کار کند
  base: "./",
  // اجازه‌ی دامنه‌ی پیش‌نمایش میزبان (Arena/E2B) و شبکه‌ی محلی؛
  // بدون این، Vite درخواست‌های دامنه‌ی preview را با 403 رد می‌کند.
  preview: {
    host: "0.0.0.0",
    allowedHosts: true,
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
  },
  build: {
    target: "es2020",
    sourcemap: false,
  },
}));
