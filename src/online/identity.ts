const ALPH = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // بدون 0/O و 1/I برای خوانایی

/**
 * طول کد اتاق و شناسه کاربر.
 * کد اتاق همان شناسه میزبان است و به اشتراک گذاشته می‌شود؛ ۱۰ کاراکتر از این
 * الفبا یعنی ۳۲^۱۰ ≈ ۱٫۱×۱۰^۱۵ حالت، پس حدس‌زدن کد عملاً ناممکن است.
 */
export const CODE_LEN = 10;

/** شناسه‌های قدیمی ۶ کاراکتری هنوز پذیرفته می‌شوند تا اتاق‌های در جریان قطع نشوند */
export const UID_PATTERN = /^[A-Z0-9]{6,12}$/;

export function randomCode(len = CODE_LEN): string {
  const arr = new Uint32Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => ALPH[n % ALPH.length]).join("");
}

export function getUid(): string {
  try {
    const id = localStorage.getItem("gamenight.uid");
    // شناسه قدیمی و کوتاه (۶ کاراکتری) یک‌بار به شناسه ۱۰ کاراکتری ارتقا پیدا می‌کند
    if (id && UID_PATTERN.test(id) && id.length >= CODE_LEN) return id;
    const fresh = randomCode(CODE_LEN);
    localStorage.setItem("gamenight.uid", fresh);
    return fresh;
  } catch {
    return randomCode(CODE_LEN);
  }
}

export function resetUid(): string {
  const id = randomCode(CODE_LEN);
  try {
    localStorage.setItem("gamenight.uid", id);
  } catch {
    /* ignore */
  }
  return id;
}

export function normalizeCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);
}

export function joinLink(code: string): string {
  const base = window.location.href.split("#")[0];
  return `${base}#/online?join=${code}`;
}
