/**
 * رمزنگاری پیام‌های اتاق.
 *
 * چرا: پیام‌ها از بروکرهای عمومی MQTT رد می‌شوند و هر کسی می‌تواند روی تاپیک‌ها
 * گوش بدهد. با AES-GCM و کلیدی که از کد اتاق مشتق می‌شود، محتوای بازی و نام
 * بازیکنان فقط برای کسانی قابل خواندن است که کد اتاق را دارند.
 */

const PREFIX = "e1:";
const FALLBACK = "p1:";
const te = new TextEncoder();
const td = new TextDecoder();

export interface RoomCipher {
  /** متن آماده انتشار (رشته) از یک شیء */
  seal(value: unknown): Promise<string>;
  /** برگرداندن شیء از متن دریافتی؛ نامعتبر → null */
  open(payload: unknown): Promise<Record<string, unknown> | null>;
}

function toBase64(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function subtleCrypto(): SubtleCrypto | null {
  const c = (globalThis as unknown as { crypto?: Crypto }).crypto;
  return c && c.subtle ? c.subtle : null;
}

async function deriveKey(code: string): Promise<CryptoKey | null> {
  const subtle = subtleCrypto();
  if (!subtle) return null;
  const material = await subtle.digest("SHA-256", te.encode(`shabbazi/v2/room/${code}`));
  return subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function createRoomCipher(code: string): RoomCipher {
  const keyPromise: Promise<CryptoKey | null> = deriveKey(code).catch(() => null);

  return {
    async seal(value: unknown): Promise<string> {
      const text = JSON.stringify(value ?? null);
      const key = await keyPromise;
      const subtle = subtleCrypto();
      if (!key || !subtle) return FALLBACK + text; // محیط بدون WebCrypto (http غیرامن)
      const iv = new Uint8Array(new ArrayBuffer(12));
      crypto.getRandomValues(iv);
      const cipher = await subtle.encrypt({ name: "AES-GCM", iv }, key, te.encode(text));
      return `${PREFIX}${toBase64(iv)}.${toBase64(new Uint8Array(cipher))}`;
    },

    async open(payload: unknown): Promise<Record<string, unknown> | null> {
      if (typeof payload !== "string" || payload.length === 0) return null;

      if (payload.startsWith(FALLBACK)) {
        try {
          return JSON.parse(payload.slice(FALLBACK.length)) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
      if (!payload.startsWith(PREFIX)) return null;

      const [ivText, dataText] = payload.slice(PREFIX.length).split(".");
      if (!ivText || !dataText) return null;

      const key = await keyPromise;
      const subtle = subtleCrypto();
      if (!key || !subtle) return null;

      try {
        const plain = await subtle.decrypt(
          { name: "AES-GCM", iv: fromBase64(ivText) },
          key,
          fromBase64(dataText),
        );
        return JSON.parse(td.decode(plain)) as Record<string, unknown>;
      } catch {
        return null; // کلید اشتباه یا پیام دست‌کاری‌شده
      }
    },
  };
}

/** پیام رمزشده یا متن ساده را یکدست می‌کند (برای سازگاری با نسخه قدیمی) */
export function isSealed(data: Record<string, unknown> | null): data is { e: string } {
  return Boolean(data && typeof (data as { e?: unknown }).e === "string");
}
