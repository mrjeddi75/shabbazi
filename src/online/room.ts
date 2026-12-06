import { useCallback, useEffect, useRef, useState } from "react";
import { createRoomCipher, isSealed, type RoomCipher } from "./crypto";
import { UID_PATTERN } from "./identity";
import { Relay, TOPIC_PREFIX, type RelayOptions } from "./relay";
import type { Member, RoomAction, RoomInfo, RoomState } from "./types";

export type RoomStatus = "connecting" | "ready" | "reconnecting" | "notfound" | "hostaway" | "kicked" | "closed";

type Reducer = (s: RoomState, a: RoomAction, uid: string) => RoomState;
type WSCtor = RelayOptions["WS"];

export const topics = (code: string) => ({
  info: `${TOPIC_PREFIX}/rooms/${code}`,
  state: `${TOPIC_PREFIX}/r/${code}/s`,
  act: `${TOPIC_PREFIX}/r/${code}/a`,
});
export const ROOMS_WILDCARD = `${TOPIC_PREFIX}/rooms/+`;

const UID_RE = UID_PATTERN;
/** سقف اعضای هر اتاق؛ جلوی پر شدن اتاق با ورودهای خودکار را می‌گیرد */
const MAX_MEMBERS = 16;
/** سقف پیام هر کاربر در پنجره زمانی (ضد اسپم) */
const MSG_LIMIT = 45;
const MSG_WINDOW = 5000;
const SAVE_KEY = (code: string) => `gamenight.room.${code}`;
const SAVE_TTL = 6 * 60 * 60 * 1000;
const HOST_BEAT = 12000;
const GUEST_PING = 8000;
const MEMBER_TIMEOUT = 25000;
const HOST_TIMEOUT = 40000;
const FRESH_SKEW = 120000;

function rid(n = 8) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => (x % 36).toString(36)).join("");
}

function upsertMember(s: RoomState, uid: string, name: string, online: boolean): RoomState {
  const exists = s.members.find((m) => m.uid === uid);
  if (exists && exists.online === online && (!name || exists.name === name)) return s;
  const members: Member[] = exists
    ? s.members.map((m) => (m.uid === uid ? { ...m, name: name || m.name, online } : m))
    : [...s.members, { uid, name: name || "مهمان", online }];
  return { ...s, members };
}

function setOnline(s: RoomState, uid: string, online: boolean): RoomState {
  const m = s.members.find((x) => x.uid === uid);
  if (!m || m.online === online) return s;
  return { ...s, members: s.members.map((x) => (x.uid === uid ? { ...x, online } : x)) };
}

function loadSaved(code: string): RoomState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY(code));
    if (!raw) return null;
    const { at, s } = JSON.parse(raw) as { at: number; s: RoomState };
    if (Date.now() - at > SAVE_TTL || s.code !== code) return null;
    const hostUid = s.hostUid ?? s.code;
    return {
      ...s,
      hostUid,
      members: s.members.map((m) => ({ ...m, online: m.uid === hostUid })),
    };
  } catch {
    return null;
  }
}

function save(code: string, s: RoomState) {
  try {
    localStorage.setItem(SAVE_KEY(code), JSON.stringify({ at: Date.now(), s }));
  } catch {
    /* ignore */
  }
}

/**
 * اعتبارسنجی وضعیت دریافتی از شبکه.
 * وضعیت با کلید اتاق رمز می‌شود، اما هر عضو رمزنگاری‌شده می‌تواند پیام بسازد؛
 * پس شکل داده را محدود می‌کنیم تا نه رابط کاربری خراب شود و نه حافظه پر شود.
 */
export function sanitizeState(raw: unknown, code: string): RoomState | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.code !== code) return null;
  const hostUid = typeof o.hostUid === "string" && UID_PATTERN.test(o.hostUid) ? o.hostUid : code;
  if (!Array.isArray(o.members)) return null;
  const members: Member[] = o.members
    .slice(0, 48)
    .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === "object")
    .map((m) => ({
      uid: String(m.uid ?? ""),
      name: String(m.name ?? "").slice(0, 20) || "مهمان",
      online: Boolean(m.online),
    }))
    .filter((m) => UID_PATTERN.test(m.uid));
  if (!members.some((m) => m.uid === hostUid)) return null;
  const chat = Array.isArray(o.chat)
    ? o.chat
        .slice(-60)
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
        .map((c) => ({
          id: String(c.id ?? ""),
          uid: String(c.uid ?? ""),
          name: String(c.name ?? "").slice(0, 20),
          text: String(c.text ?? "").slice(0, 280),
          at: Number(c.at) || 0,
        }))
        .filter((c) => c.id && c.text)
    : undefined;
  const opts: Record<string, number> = {};
  if (o.opts && typeof o.opts === "object") {
    for (const [k, v] of Object.entries(o.opts as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) opts[k] = v;
    }
  }
  return {
    code,
    hostUid,
    members,
    game: typeof o.game === "string" ? o.game : null,
    g: o.g ?? null,
    opts,
    v: Number(o.v) || 0,
    kicked: Array.isArray(o.kicked) ? o.kicked.filter((u) => typeof u === "string").slice(-20) : undefined,
    chat,
    lastKick: typeof o.lastKick === "string" ? o.lastKick : undefined,
  };
}

export function clearSavedRoom(code: string) {
  try {
    localStorage.removeItem(SAVE_KEY(code));
  } catch {
    /* ignore */
  }
}

interface Listener {
  onState: (s: RoomState) => void;
  onStatus: (st: RoomStatus, relays: number) => void;
}

/* ================================ HOST ================================ */
export class HostRoom {
  private relay: Relay;
  private state: RoomState;
  private sid = rid();
  private lastSeen = new Map<string, number>();
  private lastChat = new Map<string, number>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private infoKey = "";
  private T: ReturnType<typeof topics>;
  private relays = 0;
  /** صف انتشار رمزگذاری‌شده تا ترتیب پیام‌ها حفظ شود */
  private outbox: Promise<void> = Promise.resolve();
  private cipher: RoomCipher = createRoomCipher("");
  private rate = new Map<string, number[]>();

  constructor(
    private code: string,
    private hostUid: string,
    private name: string,
    private pub: boolean,
    private reducer: Reducer,
    private l: Listener,
    WS?: WSCtor,
    persist = true,
  ) {
    this.T = topics(code);
    this.cipher = createRoomCipher(code);
    const saved = persist ? loadSaved(code) : null;
    const base: RoomState = saved
      ? { ...saved, hostUid: saved.hostUid ?? saved.code }
      : { code, hostUid, members: [], game: null, g: null, opts: {}, v: 0 };
    this.state = upsertMember(base, hostUid, name, true);
    this.persist = persist;
    this.relay = new Relay({
      WS,
      will: { topic: this.T.info, data: null, retain: true },
      onStatus: (n) => {
        this.relays = n;
        this.l.onStatus(n > 0 ? "ready" : "reconnecting", n);
      },
      onBrokerConnect: () => {
        // republish everything to (re)connected broker(s)
        this.publishState({ sid: this.sid, s: this.state }, true);
        this.publishInfo(true);
      },
      onMessage: (topic, data) => {
        if (topic === this.T.act && data) void this.onWire(data);
      },
    });
  }
  private persist: boolean;

  start() {
    this.l.onState(this.state);
    this.l.onStatus("connecting", 0);
    this.relay.subscribe(this.T.act);
    this.relay.start();
    this.timers.push(setInterval(() => this.publishInfo(true), HOST_BEAT));
    this.timers.push(
      setInterval(() => {
        const now = Date.now();
        let s = this.state;
        for (const m of s.members) {
          if (m.uid === this.hostUid || !m.online) continue;
          if (now - (this.lastSeen.get(m.uid) ?? 0) > MEMBER_TIMEOUT) s = setOnline(s, m.uid, false);
        }
        if (s !== this.state) this.commit(s);
      }, 4000),
    );
  }

  /** Close the room for everyone (explicit leave). */
  stop(closeRoom = true) {
    this.timers.forEach(clearInterval);
    if (closeRoom) {
      this.relay.publish(this.T.info, null, true);
      this.publishState({ sid: this.sid, closed: true }, true);
    }
    this.relay.stop();
  }

  setName(name: string) {
    this.name = name;
    this.commit(upsertMember(this.state, this.hostUid, name, true));
  }

  setPublic(pub: boolean) {
    this.pub = pub;
    this.publishInfo(true);
  }

  dispatch(a: RoomAction, from = this.hostUid) {
    if (a?.type === "chat") {
      const now = Date.now();
      if (now - (this.lastChat.get(from) ?? 0) < 700) return;
      this.lastChat.set(from, now);
    }
    let next: RoomState;
    try {
      next = this.reducer(this.state, a, from);
    } catch (e) {
      console.error(e);
      return;
    }
    if (next !== this.state) this.commit(next);
  }

  get relayCount() {
    return this.relays;
  }

  /**
   * پیام خام برگشتی از بروکر: فقط پیام رمزشده پذیرفته می‌شود.
   * پذیرفتن پیام بدون رمز یعنی هر کسی روی بروکر عمومی می‌توانست اکشن تزریق کند.
   */
  private async onWire(data: Record<string, unknown>) {
    try {
      if (!isSealed(data)) return;
      const opened = await this.cipher.open(data.e);
      if (opened) this.onAct(opened);
    } catch (error) {
      console.error(error);
    }
  }

  /** محدودیت نرخ پیام هر کاربر (ضد اسپم روی بروکر عمومی) */
  private allowRate(uid: string): boolean {
    const now = Date.now();
    const hits = (this.rate.get(uid) ?? []).filter((t) => now - t < MSG_WINDOW);
    if (hits.length >= MSG_LIMIT) {
      this.rate.set(uid, hits);
      return false;
    }
    hits.push(now);
    this.rate.set(uid, hits);
    return true;
  }

  private onAct(d: Record<string, unknown>) {
    const u = String(d.uid ?? "");
    if (!UID_RE.test(u) || u === this.hostUid) return;
    // کسی که اخراج شده می‌تواند با «درخواست ورود مجدد» برگردد (رجوع به unblock)
    if (this.state.kicked?.includes(u) && d.k !== "hello") return;
    if (!this.allowRate(u)) return;

    const name = String(d.name ?? "").slice(0, 20);
    const known = this.state.members.some((m) => m.uid === u);

    switch (d.k) {
      case "hello": {
        // ظرفیت فقط بر اساس اعضای آنلاین است؛ وگرنه با ۱۶ ورود/خروج اتاق برای همیشه پر می‌شد
        if (this.state.kicked?.includes(u)) return;
        const onlineCount = this.state.members.filter((m) => m.online).length;
        if (!known && onlineCount >= MAX_MEMBERS) return;
        this.lastSeen.set(u, Date.now());
        this.commitIfChanged(upsertMember(this.state, u, name, true));
        // commit خودش وضعیت را منتشر می‌کند؛ انتشار دوباره باعث رمزگذاری تکراری و اسپم می‌شد
        if (!this.state.members.some((m) => m.uid === u)) this.publishState({ sid: this.sid, s: this.state }, true);
        break;
      }
      case "ping": {
        if (!known) return;
        this.lastSeen.set(u, Date.now());
        this.commitIfChanged(upsertMember(this.state, u, name, true));
        break;
      }
      case "bye":
        if (!known) return;
        this.lastSeen.delete(u);
        this.commitIfChanged(setOnline(this.state, u, false));
        break;
      case "act": {
        // اکشن فقط از عضو پذیرفته‌شده؛ ورود باید قبلاً با hello انجام شده باشد
        if (!known) return;
        this.lastSeen.set(u, Date.now());
        const s = upsertMember(this.state, u, name, true);
        if (s !== this.state) this.commit(s);
        if (d.a && typeof d.a === "object") this.dispatch(d.a as RoomAction, u);
        break;
      }
    }
  }

  private commitIfChanged(s: RoomState) {
    if (s !== this.state) this.commit(s);
  }

  private commit(s: RoomState) {
    this.state = { ...s, v: s.v + 1 };
    this.l.onState(this.state);
    this.publishState({ sid: this.sid, s: this.state }, true);
    this.publishInfo(false);
    if (this.persist) save(this.code, this.state);
  }

  /**
   * وضعیت اتاق رمزگذاری و منتشر می‌شود. صف، ترتیب انتشار را حفظ می‌کند تا
   * نسخه قدیمی‌تر روی جدیدتر ننشیند.
   */
  private publishState(payload: Record<string, unknown>, retain: boolean) {
    this.outbox = this.outbox
      .then(async () => {
        const sealed = await this.cipher.seal(payload);
        this.relay.publish(this.T.state, { e: sealed }, retain);
      })
      .catch(() => {
        /* یک انتشار ناموفق نباید صف را قفل کند */
      });
  }

  /**
   * اطلاعات عمومی اتاق برای فهرست اتاق‌ها.
   * اتاق خصوصی هیچ نام/تعداد/بازی‌ای منتشر نمی‌کند؛ فقط یک ضربان زمانی تا
   * مهمان‌ها بفهمند میزبان آنلاین است.
   */
  private publishInfo(force: boolean) {
    const now = Date.now();
    if (!this.pub) {
      if (!force && this.infoKey === "private") return;
      this.infoKey = "private";
      this.relay.publish(this.T.info, { code: this.code, pub: false, at: now }, true);
      return;
    }

    const s = this.state;
    const info: RoomInfo = {
      code: this.code,
      host: this.name,
      game: s.game,
      playing: !!s.g,
      count: s.members.filter((m) => m.online).length,
      pub: true,
      at: now,
    };
    const key = `${info.host}|${info.game}|${info.playing}|${info.count}|${info.pub}`;
    if (!force && key === this.infoKey) return;
    this.infoKey = key;
    this.relay.publish(this.T.info, info as unknown as Record<string, unknown>, true);
  }
}

/* ================================ GUEST ================================ */
export class GuestRoom {
  private relay: Relay;
  private T: ReturnType<typeof topics>;
  private state: RoomState | null = null;
  private sid = "";
  private hostSeen = 0;
  private startedAt = Date.now();
  private relays = 0;
  private kicked = false;
  private closed = false;
  private timers: ReturnType<typeof setInterval>[] = [];
  private lastStatus: RoomStatus | null = null;
  private lastRelays = -1;
  private cipher: RoomCipher = createRoomCipher("");
  private outbox: Promise<void> = Promise.resolve();

  constructor(
    private code: string,
    private uid: string,
    private name: string,
    private l: Listener,
    WS?: WSCtor,
  ) {
    this.T = topics(code);
    this.cipher = createRoomCipher(code);
    this.relay = new Relay({
      WS,
      will: { topic: this.T.act, data: { k: "bye", uid }, retain: false },
      onStatus: (n) => {
        this.relays = n;
        this.evaluate();
      },
      onBrokerConnect: () => this.hello(),
      onMessage: (topic, data, retained) => this.onMsg(topic, data, retained),
    });
  }

  start() {
    this.l.onStatus("connecting", 0);
    this.relay.subscribe(this.T.state);
    this.relay.subscribe(this.T.info);
    this.relay.start();
    this.timers.push(setInterval(() => this.send("ping"), GUEST_PING));
    this.timers.push(setInterval(() => this.evaluate(), 2000));
  }

  stop() {
    this.timers.forEach(clearInterval);
    if (!this.kicked) this.relay.publish(this.T.act, { k: "bye", uid: this.uid }, false);
    this.relay.stop();
  }

  setName(name: string) {
    this.name = name;
    this.hello();
  }

  dispatch(a: RoomAction) {
    this.send("act", { a });
  }

  retry() {
    this.startedAt = Date.now();
    this.closed = false;
    this.hello();
    this.evaluate();
  }

  private hello() {
    this.send("hello");
  }

  private send(k: string, extra: Record<string, unknown> = {}) {
    if (this.kicked) return;
    const payload = { k, uid: this.uid, name: this.name, ...extra };
    this.outbox = this.outbox
      .then(async () => {
        const sealed = await this.cipher.seal(payload);
        this.relay.publish(this.T.act, { e: sealed }, false);
      })
      .catch(() => {
        /* انتشار ناموفق، بقیه پیام‌ها را متوقف نمی‌کند */
      });
  }

  private async onMsg(topic: string, data: Record<string, unknown> | null, retained: boolean) {
    if (topic === this.T.info) {
      if (data && typeof data.at === "number" && (!retained || Math.abs(Date.now() - data.at) < FRESH_SKEW)) {
        this.hostSeen = Date.now();
        this.closed = false;
      }
      this.evaluate();
      return;
    }
    if (topic !== this.T.state || !data) return;
    const plain = isSealed(data) ? await this.cipher.open(data.e) : data;
    if (!plain) return;
    this.applyState(plain, retained);
  }

  private applyState(data: Record<string, unknown>, retained: boolean) {
    if (data.closed) {
      if (!retained || (this.state && data.sid === this.sid)) this.closed = true;
      this.evaluate();
      return;
    }
    const s = sanitizeState(data.s, this.code);
    const sid = String(data.sid ?? "");
    if (!s) return;
    if (this.state && sid === this.sid && s.v <= this.state.v) return;
    this.sid = sid;
    this.state = s;
    this.closed = false;
    if (!retained) this.hostSeen = Date.now();
    if (s.kicked?.includes(this.uid) && !s.members.some((m) => m.uid === this.uid)) this.kicked = true;
    this.l.onState(s);
    this.evaluate();
  }

  private evaluate() {
    let st: RoomStatus;
    const now = Date.now();
    if (this.kicked) st = "kicked";
    else if (this.closed) st = "closed";
    else if (this.relays === 0) st = this.state ? "reconnecting" : "connecting";
    else if (!this.state || now - this.hostSeen > HOST_TIMEOUT) {
      if (!this.state) st = now - this.startedAt > 12000 ? "notfound" : "connecting";
      else if (!this.hostSeen && now - this.startedAt < 10000) st = "connecting";
      else st = "hostaway";
    } else st = "ready";
    if (st === this.lastStatus && this.lastRelays === this.relays) return;
    this.lastStatus = st;
    this.lastRelays = this.relays;
    this.l.onStatus(st, this.relays);
  }
}

/* ================================ hooks ================================ */
interface UseRoomOptions {
  role: "host" | "guest";
  code: string;
  uid: string;
  name: string;
  pub: boolean;
  reducer: Reducer;
}

export function useRoom({ role, code, uid, name, pub, reducer }: UseRoomOptions) {
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const [relays, setRelays] = useState(0);
  const [state, setState] = useState<RoomState | null>(null);
  const roomRef = useRef<HostRoom | GuestRoom | null>(null);
  const reducerRef = useRef(reducer);
  reducerRef.current = reducer;
  const nameRef = useRef(name);
  nameRef.current = name;
  const pubRef = useRef(pub);
  pubRef.current = pub;

  useEffect(() => {
    if (!code) return;
    setState(null);
    setStatus("connecting");
    const l: Listener = {
      onState: setState,
      onStatus: (st, n) => {
        setStatus(st);
        setRelays(n);
      },
    };
    const room =
      role === "host"
        ? new HostRoom(
            code,
            uid,
            nameRef.current,
            pubRef.current,
            (s, a, u) => reducerRef.current(s, a, u),
            l,
          )
        : new GuestRoom(code, uid, nameRef.current, l);
    roomRef.current = room;
    room.start();
    return () => {
      room.stop();
      roomRef.current = null;
    };
  }, [role, code, uid]);

  useEffect(() => {
    roomRef.current?.setName(name);
  }, [name]);

  useEffect(() => {
    const r = roomRef.current;
    if (r instanceof HostRoom) r.setPublic(pub);
  }, [pub]);

  const send = useCallback((a: RoomAction) => roomRef.current?.dispatch(a), []);
  const retry = useCallback(() => {
    const r = roomRef.current;
    if (r instanceof GuestRoom) r.retry();
  }, []);

  return { status, relays, state, send, retry };
}

/** Live list of public rooms. */
export function useRoomList(enabled: boolean, excludeCode?: string) {
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [relays, setRelays] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const map = new Map<string, { info: RoomInfo; seen: number }>();
    const flush = () =>
      setRooms(
        [...map.values()]
          .map((e) => e.info)
          .filter((r) => r.code !== excludeCode)
          .sort((a, b) => Number(a.playing) - Number(b.playing) || b.count - a.count || b.at - a.at),
      );
    const relay = new Relay({
      onStatus: (n) => {
        setRelays(n);
        if (n > 0) setTimeout(() => setReady(true), 2500);
      },
      onMessage: (topic, data, retained) => {
        const code = topic.split("/").pop() ?? "";
        if (!UID_RE.test(code)) return;
        if (!data) {
          map.delete(code);
          flush();
          return;
        }
        const info = data as unknown as RoomInfo;
        if (!info.pub || typeof info.at !== "number") {
          map.delete(code);
          flush();
          return;
        }
        if (retained && Math.abs(Date.now() - info.at) > FRESH_SKEW) return;
        const prev = map.get(code);
        if (!prev || info.at >= prev.info.at) map.set(code, { info: { ...info, code }, seen: Date.now() });
        else prev.seen = Date.now();
        flush();
      },
    });
    relay.subscribe(ROOMS_WILDCARD);
    relay.start();
    const iv = setInterval(() => {
      const now = Date.now();
      let changed = false;
      map.forEach((e, k) => {
        if (now - e.seen > HOST_TIMEOUT + 5000) {
          map.delete(k);
          changed = true;
        }
      });
      if (changed) flush();
    }, 4000);
    return () => {
      clearInterval(iv);
      relay.stop();
      setReady(false);
    };
  }, [enabled, excludeCode]);

  return { rooms, relays, ready };
}
