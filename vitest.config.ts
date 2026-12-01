import { defineConfig } from "vite";

// تنظیمات تست: فقط ماژول‌های خالص (شناسه، رمزنگاری، پروتکل) تست می‌شوند.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
