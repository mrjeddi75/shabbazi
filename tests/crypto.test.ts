import { describe, expect, it } from "vitest";
import { createRoomCipher, isSealed } from "../src/online/crypto";

describe("room cipher", () => {
  it("پیام را با همان کد اتاق باز می‌کند", async () => {
    const cipher = createRoomCipher("ABCDEFGH23");
    const payload = { k: "act", a: { type: "start" }, name: "میزبان" };

    const sealed = await cipher.seal(payload);
    expect(sealed.startsWith("e1:")).toBe(true);
    expect(sealed).not.toContain("start"); // محتوا در متن دیده نمی‌شود
    await expect(cipher.open(sealed)).resolves.toEqual(payload);
  });

  it("با کد اشتباه، محتوا خوانده نمی‌شود", async () => {
    const sender = createRoomCipher("ABCDEFGH23");
    const attacker = createRoomCipher("ZZZZZZZZZZ");
    const sealed = await sender.seal({ secret: "x" });

    await expect(attacker.open(sealed)).resolves.toBeNull();
  });

  it("پیام دست‌کاری‌شده را رد می‌کند", async () => {
    const cipher = createRoomCipher("ABCDEFGH23");
    const sealed = await cipher.seal({ v: 1 });
    const [head, data] = sealed.split(".");
    const flipped = head + "." + data.slice(0, -2) + (data.endsWith("AA") ? "BB" : "AA");

    await expect(cipher.open(flipped)).resolves.toBeNull();
  });

  it("ورودی نامعتبر یا متن ساده بی‌خطر است", async () => {
    const cipher = createRoomCipher("ABCDEFGH23");
    await expect(cipher.open(null)).resolves.toBeNull();
    await expect(cipher.open("سلام")).resolves.toBeNull();
    await expect(cipher.open(42)).resolves.toBeNull();
  });

  it("isSealed فقط پیام‌های حاوی رشته e را تأیید می‌کند", () => {
    expect(isSealed({ e: "e1:x" })).toBe(true);
    expect(isSealed({ sid: "1" })).toBe(false);
    expect(isSealed(null)).toBe(false);
  });
});
