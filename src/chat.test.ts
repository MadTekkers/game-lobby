import { describe, expect, it } from "vitest";
import { cleanMessage, makeThrottle, mergeMessages, unreadCount, chatError, CHAT_MAX, type ChatMsg } from "./chat/chatLogic";

const msg = (id: number, player = "A"): ChatMsg => ({ id, room_id: "r", player, body: "x" + id, created_at: new Date(id * 1000).toISOString() });

describe("cleanMessage", () => {
  it("trims and rejects empty", () => {
    expect(cleanMessage("  hi  ")).toBe("hi");
    expect(cleanMessage("   ")).toBeNull();
    expect(cleanMessage("")).toBeNull();
    expect(cleanMessage("\n\t")).toBeNull();
  });
  it("flattens newlines/control chars and collapses spaces", () => {
    expect(cleanMessage("a\nb\r\nc\u0007d")).toBe("a b c d");
  });
  it("keeps HTML as literal text (rendering is plain text)", () => {
    expect(cleanMessage("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
  });
  it("caps at 280 characters without splitting emoji", () => {
    expect(Array.from(cleanMessage("a".repeat(400))!).length).toBe(CHAT_MAX);
    const e = cleanMessage("🔥".repeat(300))!;
    expect(Array.from(e).length).toBe(CHAT_MAX);
    expect(e.endsWith("🔥")).toBe(true);
  });
});

describe("makeThrottle", () => {
  it("allows 5 per 10s then blocks", () => {
    const t = makeThrottle(5, 10_000);
    for (let i = 0; i < 5; i++) expect(t.tryTake(1000 + i)).toBe(true);
    expect(t.tryTake(1010)).toBe(false);
    expect(t.waitMs(1010)).toBe(10_000 - 10);
  });
  it("frees up after the window slides", () => {
    const t = makeThrottle(2, 1000);
    expect(t.tryTake(0)).toBe(true); expect(t.tryTake(10)).toBe(true); expect(t.tryTake(500)).toBe(false);
    expect(t.tryTake(1001)).toBe(true);
    expect(t.waitMs(1002)).toBeGreaterThan(0);
    expect(t.waitMs(2100)).toBe(0);
  });
});

describe("mergeMessages / unreadCount", () => {
  it("dedupes by id and sorts oldest first", () => {
    const m = mergeMessages([msg(3), msg(1)], [msg(2), msg(3)]);
    expect(m.map((x) => x.id)).toEqual([1, 2, 3]);
  });
  it("keeps only the newest cap", () => {
    expect(mergeMessages([], [1, 2, 3, 4].map((i) => msg(i)), 2).map((x) => x.id)).toEqual([3, 4]);
  });
  it("counts only others' messages after last seen", () => {
    expect(unreadCount([msg(1, "B"), msg(2, "me"), msg(3, "B"), msg(4, "B")], "me", 1)).toBe(2);
  });
  it("friendly errors", () => {
    expect(chatError("slow down")).toMatch(/Slow down/);
    expect(chatError(undefined)).toMatch(/connection/);
  });
});
