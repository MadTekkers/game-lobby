// Pure helpers for room chat (validation, client throttle, merging) — unit tested in src/chat.test.ts.
export const CHAT_MAX = 280;
export type ChatMsg = { id: number; room_id: string; player: string; body: string; created_at: string };

/** Trim, turn control characters (incl. newlines) into spaces, cap at 280 characters. Returns null if nothing is left. */
export function cleanMessage(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const s = (raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/ {2,}/g, " ").trim();
  if (!s) return null;
  const chars = Array.from(s); // cut on code points so emoji are never split
  return chars.length > CHAT_MAX ? chars.slice(0, CHAT_MAX).join("").trimEnd() : s;
}

/** Sliding-window limiter: at most `max` sends per `windowMs` (the database enforces the same 5 per 10 s). */
export function makeThrottle(max = 5, windowMs = 10_000) {
  let stamps: number[] = [];
  const prune = (now: number) => { stamps = stamps.filter((t) => now - t < windowMs); };
  return {
    tryTake(now = Date.now()): boolean { prune(now); if (stamps.length >= max) return false; stamps.push(now); return true; },
    /** Milliseconds until the next send is allowed (0 = now). */
    waitMs(now = Date.now()): number { prune(now); return stamps.length < max ? 0 : windowMs - (now - stamps[0]); },
  };
}

/** Union by id, oldest first, keep the newest `cap`. */
export function mergeMessages(a: ChatMsg[], b: ChatMsg[], cap = 200): ChatMsg[] {
  const m = new Map<number, ChatMsg>();
  for (const x of a) m.set(x.id, x);
  for (const x of b) m.set(x.id, x);
  return [...m.values()].sort((x, y) => x.id - y.id).slice(-cap);
}

export function unreadCount(msgs: ChatMsg[], me: string, lastSeenId: number): number {
  return msgs.filter((m) => m.id > lastSeenId && m.player !== me).length;
}

export const QUICK_REACTIONS = ["👍", "😂", "😮", "🔥", "nice!", "so close", "gg"];

/** Short local time, e.g. "8:42 PM". */
export function chatTime(iso: string): string {
  const d = new Date(iso);
  return isNaN(+d) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Turn a database error into something friendly. */
export function chatError(msg: string | undefined): string {
  if (!msg) return "Couldn't send — check your connection";
  if (/slow down/i.test(msg)) return "Slow down a sec — too many messages";
  if (/no such room/i.test(msg)) return "This room isn't set up yet — try again in a moment";
  return "Couldn't send — check your connection";
}
