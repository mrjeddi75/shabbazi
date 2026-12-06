import path from "path";
import { fileURLToPath } from "url";
import { defineConfig } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * تنظیمات تست: ماژول‌های خالص (شناسه، رمزنگاری، منطق اتاق/رجیستری) تست می‌شوند.
 * alias همان alias پروژه است؛ بدون آن، هر ماژولی که `@/...` ایمپورت کند
 * (مثل رجیستری بازی‌ها) در تست قابل بارگیری نبود.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    // منطق خالص در node و تست‌های کامپوننت در jsdom اجرا می‌شوند
    environment: "jsdom",
    environmentMatchGlobs: [["tests/{identity,crypto,room}.test.ts", "node"]],
    include: ["tests/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      include: ["src/online/**/*.{ts,tsx}"],
      exclude: ["src/online/games/**"],
    },
  },
});
