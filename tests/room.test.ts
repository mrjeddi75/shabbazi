import { describe, expect, it } from "vitest";
import { ONLINE_BY_ID, gameOpts, hostUidOf, roomReducer, selectablePlayers } from "../src/online/registry";
import { sanitizeState } from "../src/online/room";
import type { RoomState } from "../src/online/types";

const HOST = "HOSTUID234";
const GUEST = "GUEST23456";
const GUEST2 = "GUEST78901";

function room(over: Partial<RoomState> = {}): RoomState {
  return {
    code: "ROOM123456",
    hostUid: HOST,
    members: [
      { uid: HOST, name: "میزبان", online: true },
      { uid: GUEST, name: "مهمان", online: true },
      { uid: GUEST2, name: "مهمان۲", online: true },
    ],
    game: null,
    g: null,
    opts: {},
    v: 0,
    ...over,
  };
}

describe("host authority (regression: code≠hostUid)", () => {
  it("hostUidOf از hostUid استفاده می‌کند و برای اتاق قدیمی به code برمی‌گردد", () => {
    expect(hostUidOf(room())).toBe(HOST);
    expect(hostUidOf({ ...room(), hostUid: undefined })).toBe("ROOM123456");
  });

  it("میزبان می‌تواند بازی انتخاب و شروع کند", () => {
    const selected = roomReducer(room(), { type: "select", game: "dooz" }, HOST);
    expect(selected.game).toBe("dooz");
    const started = roomReducer(selected, { type: "start" }, HOST);
    expect(started.g).not.toBeNull();
  });

  it("مهمان نمی‌تواند انتخاب/شروع/اخراج کند", () => {
    expect(roomReducer(room(), { type: "select", game: "mafia" }, GUEST).game).toBeNull();
    expect(roomReducer(room({ game: "dooz" }), { type: "start" }, GUEST).g).toBeNull();
    const kicked = roomReducer(room(), { type: "kick", uid: GUEST2 }, GUEST);
    expect(kicked.members).toHaveLength(3);
  });

  it("کسی که uid خود را برابر کد اتاق عمومی بگذارد میزبان نمی‌شود (نشت مجوز)", () => {
    const attacker = "ROOM123456";
    const s = roomReducer(room(), { type: "select", game: "mafia" }, attacker);
    expect(s.game).toBeNull();
  });
});

describe("طراحی میزبان بر اساس هر بازی", () => {
  it("دوز و منچ: میزبان خودش بازیکن است", () => {
    const s = room();
    expect(selectablePlayers(s, { ...base("dooz") }).players.map((p) => p.uid)).toContain(HOST);
    expect(selectablePlayers(s, { ...base("mench") }).players.map((p) => p.uid)).toContain(HOST);
  });

  it("مافیا: میزبان جزو بازیکنان نیست (گرداننده)", () => {
    const players = selectablePlayers(room(), base("mafia")).players.map((p) => p.uid);
    expect(players).not.toContain(HOST);
    expect(players).toEqual([GUEST, GUEST2]);
  });

  it("جاسوس: میزبان جزو بازیکنان نیست", () => {
    expect(selectablePlayers(room(), base("spy")).players.map((p) => p.uid)).not.toContain(HOST);
  });

  it("دوز با ۲ نفر (میزبان + یک مهمان) شروع می‌شود و میزبان روی صندلی است", () => {
    const two = room({ members: room().members.slice(0, 2), game: "dooz" });
    const s = roomReducer(two, { type: "start" }, HOST);
    const g = s.g as { seats: string[] };
    expect(g.seats).toContain(HOST);
    expect(g.seats).toHaveLength(2);
  });

  it("مافیا بدون مهمان کافی شروع نمی‌شود (میزبان جزو min حساب نمی‌شود)", () => {
    const two = room({ members: room().members.slice(0, 2), game: "mafia" });
    expect(roomReducer(two, { type: "start" }, HOST).g).toBeNull();
  });
});

describe("گزینه‌ها و اخراج", () => {
  it("گزینه‌های خارج از بازه محدود می‌شوند", () => {
    const s = roomReducer(room({ game: "spy" }), { type: "opts", opts: { "spy.minutes": 9999 } }, HOST);
    expect(gameOpts(base("spy"), s.opts).minutes).toBe(20);
  });

  it("گزینه‌های نامعتبر نادیده گرفته می‌شوند", () => {
    const s = roomReducer(room({ game: "spy" }), { type: "opts", opts: { "spy.minutes": Number.NaN } }, HOST);
    expect(s.opts).toEqual({});
  });

  it("اخراج، عضو را حذف و در لیست مسدود ثبت می‌کند؛ unblock برمی‌گرداند", () => {
    const kicked = roomReducer(room(), { type: "kick", uid: GUEST2 }, HOST);
    expect(kicked.members.some((m) => m.uid === GUEST2)).toBe(false);
    expect(kicked.kicked).toContain(GUEST2);
    expect(kicked.lastKick).toBe(GUEST2);
    const back = roomReducer(kicked, { type: "unblock", uid: GUEST2 }, HOST);
    expect(back.kicked).not.toContain(GUEST2);
  });

  it("میزبان نمی‌تواند خودش را اخراج کند", () => {
    const s = roomReducer(room(), { type: "kick", uid: HOST }, HOST);
    expect(s.members.some((m) => m.uid === HOST)).toBe(true);
  });
});

describe("sanitizeState", () => {
  it("وضعیت معتبر را می‌پذیرد", () => {
    const s = sanitizeState(room(), "ROOM123456");
    expect(s?.members).toHaveLength(3);
  });
  it("کد اشتباه، شکل نامعتبر و بدون میزبان را رد می‌کند", () => {
    expect(sanitizeState(room(), "OTHERCODE1")).toBeNull();
    expect(sanitizeState(null, "ROOM123456")).toBeNull();
    expect(sanitizeState({ ...room(), members: [] }, "ROOM123456")).toBeNull();
    expect(sanitizeState({ ...room(), members: "x" }, "ROOM123456")).toBeNull();
  });
  it("آیتم‌های نامعتبر عضو و چت را حذف می‌کند", () => {
    const raw = room({
      members: [
        { uid: HOST, name: "میزبان", online: true },
        { uid: "bad uid!", name: "x", online: true },
      ] as never,
      chat: [{ id: "", text: "", uid: "x", name: "x", at: 0 }] as never,
    });
    const s = sanitizeState(raw, "ROOM123456");
    expect(s?.members).toHaveLength(1);
    expect(s?.chat).toHaveLength(0);
  });
});

function base(id: "dooz" | "mench" | "mafia" | "spy") {
  return ONLINE_BY_ID[id];
}
