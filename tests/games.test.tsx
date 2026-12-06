import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import type { ComponentType } from "react";
import { ONLINE_BY_ID, selectablePlayers } from "../src/online/registry";
import type { Member, RoomState } from "../src/online/types";

const HOST = "HOSTUID234";
const G1 = "GUEST23456";
const G2 = "GUEST78901";
const G3 = "GUESTABC12";

const members: Member[] = [
  { uid: HOST, name: "میزبان", online: true },
  { uid: G1, name: "علی", online: true },
  { uid: G2, name: "سارا", online: true },
  { uid: G3, name: "رضا", online: true },
];

const state: RoomState = {
  code: "ROOM123456",
  hostUid: HOST,
  members,
  game: null,
  g: null,
  opts: {},
  v: 0,
};

/** View هر بازی را با نوع امن رندر می‌کند (نوع state بازی‌ها از بیرون ناشناخته است). */
function renderView(id: keyof typeof ONLINE_BY_ID, g: unknown, me: string) {
  const def = ONLINE_BY_ID[id];
  const View = def.View as ComponentType<{
    g: unknown;
    me: string;
    hostId: string;
    members: Member[];
    send: (a: unknown) => void;
  }>;
  return render(<View g={g} me={me} hostId={HOST} members={members} send={() => undefined} />);
}

describe("نمایش درست نقش میزبان در بازی‌های آنلاین", () => {
  it("مافیا: میزبان پنل گرداننده می‌بیند و بازیکن‌ها کارت نقش", () => {
    const def = ONLINE_BY_ID.mafia;
    const { players } = selectablePlayers(state, def);
    const g = def.init(players, {}, HOST);

    const host = renderView("mafia", g, HOST);
    expect(host.container.textContent).toContain("گرداننده");
    host.unmount();

    const guest = renderView("mafia", g, G1);
    expect(guest.container.textContent).toContain("دیدن نقش");
    expect(guest.container.textContent).not.toContain("تماشاگری");
  });

  it("جاسوس: میزبان پیام گمراه‌کننده‌ی «تماشاگری» نمی‌بیند", () => {
    const def = ONLINE_BY_ID.spy;
    const { players } = selectablePlayers(state, def);
    const g = def.init(players, { "spy.minutes": 8, "spy.spies": 1 }, HOST);

    const host = renderView("spy", g, HOST);
    expect(host.container.textContent).toContain("تو گرداننده‌ای");
    expect(host.container.textContent).not.toContain("تماشاگری");
    host.unmount();

    const guest = renderView("spy", g, G1);
    expect(guest.container.textContent).toContain("دیدن نقش");
  });

  it("مافیا: میزبان جزو نقش‌ها نیست", () => {
    const def = ONLINE_BY_ID.mafia;
    const { players } = selectablePlayers(state, def);
    const g = def.init(players, {}, HOST) as { players: string[] };
    expect(g.players).not.toContain(HOST);
  });

  it("دوز: میزبان یکی از دو صندلی است", () => {
    const def = ONLINE_BY_ID.dooz;
    const { players } = selectablePlayers(state, def);
    const g = def.init(players, {}, HOST) as { seats: string[] };
    expect(g.seats).toContain(HOST);
    expect(g.seats).toHaveLength(2);
  });

  it("منچ: میزبان یکی از رنگ‌ها/مهره‌ها را دارد", () => {
    const def = ONLINE_BY_ID.mench;
    const { players } = selectablePlayers(state, def);
    const g = def.init(players, {}, HOST) as { owners: Record<number, string> };
    expect(Object.values(g.owners)).toContain(HOST);
  });
});
