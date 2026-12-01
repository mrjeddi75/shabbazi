import { describe, expect, it } from "vitest";
import { CODE_LEN, UID_PATTERN, normalizeCode, randomCode } from "../src/online/identity";

describe("randomCode", () => {
  it("طول پیش‌فرض ۱۰ کاراکتر است", () => {
    expect(randomCode()).toHaveLength(CODE_LEN);
    expect(CODE_LEN).toBe(10);
  });

  it("فقط از الفبای امن (بدون 0/O و 1/I) استفاده می‌کند", () => {
    for (let i = 0; i < 200; i += 1) {
      expect(randomCode()).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
    }
  });

  it("تکرار در ۲۰۰ کد عملاً صفر است", () => {
    const codes = new Set(Array.from({ length: 200 }, () => randomCode()));
    expect(codes.size).toBe(200);
  });
});

describe("normalizeCode", () => {
  it("حروف کوچک و ارقام فارسی را اصلاح می‌کند", () => {
    expect(normalizeCode("ab۲۳cd")).toBe("AB23CD");
  });

  it("علائم و فاصله را حذف می‌کند", () => {
    expect(normalizeCode(" AB-12 cd ")).toBe("AB12CD");
  });

  it("حداکثر ۱۲ کاراکتر نگه می‌دارد", () => {
    expect(normalizeCode("ABCDEFGHIJKLMNOP")).toHaveLength(12);
  });
});

describe("UID_PATTERN", () => {
  it("شناسه ۶ کاراکتری قدیمی و ۱۰ کاراکتری جدید را می‌پذیرد", () => {
    expect(UID_PATTERN.test("ABC234")).toBe(true);
    expect(UID_PATTERN.test("ABCDEFGH23")).toBe(true);
  });

  it("طول‌های نامعتبر و کاراکترهای غیرمجاز را رد می‌کند", () => {
    expect(UID_PATTERN.test("ABCDE")).toBe(false);
    expect(UID_PATTERN.test("ABCDEFGHIJKLM")).toBe(false);
    expect(UID_PATTERN.test("abcd1234")).toBe(false);
    expect(UID_PATTERN.test("ABC-234")).toBe(false);
  });
});
