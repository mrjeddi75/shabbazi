import { doozOnline } from "./games/doozOnline";
import { mafiaOnline } from "./games/mafiaOnline";
import { menchOnline } from "./games/menchOnline";
import { spyOnline } from "./games/spyOnline";
import type { OnlineGame, RoomAction, RoomState } from "./types";

/**
 * رجیستری بازی‌ها ناهمگن است (هر بازی نوع G/A مخصوص خودش را دارد) و TypeScript
 * نوع وجودی (existential) ندارد. به‌جای `any` در همه‌ی جای پروژه، فقط همین‌جا و
 * به‌صورت مستند نوع را پاک می‌کنیم؛ بیرون از این تابع همه‌چیز `unknown` می‌ماند.
 */
function register<G, A>(game: OnlineGame<G, A>): OnlineGame<unknown, unknown> {
  return game as unknown as OnlineGame<unknown, unknown>;
}

export const ONLINE_GAMES: OnlineGame<unknown, unknown>[] = [
  register(doozOnline),
  register(menchOnline),
  register(spyOnline),
  register(mafiaOnline),
];
export const ONLINE_BY_ID: Record<string, OnlineGame<unknown, unknown>> = Object.fromEntries(
  ONLINE_GAMES.map((g) => [g.id, g]),
);

/**
 * شناسه میزبان. `hostUid` از کد اتاق جداست؛ برای اتاق‌های قدیمی که هنوز
 * hostUid ندارند، کد اتاق به‌عنوان شناسه میزبان در نظر گرفته می‌شود.
 */
export function hostUidOf(s: RoomState): string {
  return s.hostUid ?? s.code;
}

/** آیا این بازی میزبانِ بازیکن دارد یا میزبان فقط گرداننده است؟ */
export const hostPlays = (def: OnlineGame<unknown, unknown>): boolean => def.hostPlays !== false;

/**
 * بازیکنانی که با «شروع» وارد بازی می‌شوند.
 * - بازی‌هایی که میزبان بازیکن است (دوز/منچ): میزبان اول، بعد بقیه‌ی آنلاین‌ها.
 * - بازی‌هایی که میزبان گرداننده است (مافیا/جاسوس): فقط اعضای آنلاین غیرمیزبان.
 */
export function selectablePlayers(s: RoomState, def: OnlineGame<unknown, unknown>) {
  const hostUid = hostUidOf(s);
  const host = s.members.filter((m) => m.uid === hostUid);
  const others = s.members.filter((m) => m.online && m.uid !== hostUid);
  const players = hostPlays(def) ? [...host, ...others] : others;
  return { hostUid, players: players.slice(0, def.max) };
}

export function gameOpts(def: OnlineGame<unknown, unknown>, opts: Record<string, number>) {
  const out: Record<string, number> = {};
  def.options?.forEach((o) => (out[o.key] = opts[`${def.id}.${o.key}`] ?? o.def));
  return out;
}

/** گزینه‌ها را به بازه‌ی مجاز همان بازی محدود می‌کند (ضد ارسال مقدار خارج از بازه از سمت مهمان). */
function clampOpts(def: OnlineGame<unknown, unknown>, incoming: Record<string, number>) {
  const out: Record<string, number> = {};
  for (const o of def.options ?? []) {
    const key = `${def.id}.${o.key}`;
    const raw = incoming[key];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const step = o.step ?? 1;
    const clamped = Math.min(o.max, Math.max(o.min, raw));
    out[key] = Math.round(clamped / step) * step;
  }
  return out;
}

export function roomReducer(s: RoomState, a: RoomAction, uid: string): RoomState {
  const isHost = uid === hostUidOf(s);
  switch (a.type) {
    case "chat": {
      const member = s.members.find((m) => m.uid === uid && m.online);
      if (!member || typeof a.text !== "string" || typeof a.id !== "string") return s;
      const text = a.text.trim();
      if (!text || text.length > 280 || !/^[a-zA-Z0-9-]{8,64}$/.test(a.id)) return s;
      if (s.chat?.some((m) => m.id === a.id)) return s;
      return { ...s, chat: [...(s.chat ?? []).slice(-49), { id: a.id, uid, name: member.name, text, at: Date.now() }] };
    }
    case "select":
      if (!isHost) return s;
      return { ...s, game: a.game && ONLINE_BY_ID[a.game] ? a.game : null, g: null };
    case "opts": {
      if (!isHost || !s.game) return s;
      const def = ONLINE_BY_ID[s.game];
      const patch = clampOpts(def, a.opts ?? {});
      if (Object.keys(patch).length === 0) return s;
      return { ...s, opts: { ...s.opts, ...patch } };
    }
    case "start": {
      if (!isHost || !s.game) return s;
      const def = ONLINE_BY_ID[s.game];
      const { hostUid, players } = selectablePlayers(s, def);
      // در بازی‌هایی که میزبان گرداننده است، اگر میزبان پذیرفته نشده باشد هم اجازه‌ی شروع ندارد
      if (!s.members.some((m) => m.uid === hostUid)) return s;
      if (players.length < def.min) return s;
      return { ...s, g: def.init(players, gameOpts(def, s.opts), hostUid), lastKick: undefined };
    }
    case "lobby":
      if (!isHost) return s;
      return { ...s, g: null };
    case "unblock": {
      // میزبان می‌تواند اخراج یک نفر را لغو کند تا دوباره بتواند برگردد
      if (!isHost || !a.uid) return s;
      return { ...s, kicked: (s.kicked ?? []).filter((u) => u !== a.uid) };
    }
    case "kick": {
      if (!isHost || a.uid === hostUidOf(s) || a.uid === uid) return s;
      return {
        ...s,
        members: s.members.filter((m) => m.uid !== a.uid),
        kicked: [...(s.kicked ?? []).slice(-20), a.uid],
        lastKick: a.uid,
      };
    }
    case "g": {
      if (!s.g || !s.game) return s;
      const def = ONLINE_BY_ID[s.game];
      const g = def.reduce(s.g, a.a, uid, s.members, hostUidOf(s));
      return g === s.g ? s : { ...s, g };
    }
  }
  return s;
}
