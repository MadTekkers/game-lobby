import { chromium } from "playwright-core";
const BASE = process.env.BASE || "http://127.0.0.1:4173/";
const OUT = process.env.OUT || "/workspace/screenshots/chat";
const TAG = process.env.TAG || "local";
const stamp = Date.now().toString(36);
const rooms = { wordle: "chattest" + stamp + "w", connections: "chattest" + stamp + "c" };
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const res = {};
const mk = async (name, w, h, mobile) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2 });
  await ctx.addInitScript((n) => { localStorage.setItem("gm_player", n); localStorage.setItem("gm_sound", "off"); }, name);
  const p = await ctx.newPage(); p.on("pageerror", (e) => console.log(name, "pageerror", e.message));
  return p;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function openChat(p) { if (await p.locator(".chat-panel").count()) return; await p.locator(".chat-fab, .chat-tab").first().click(); await p.locator(".chat-input").waitFor(); }
async function say(p, t) { await openChat(p); await p.locator(".chat-input").fill(""); await p.locator(".chat-input").type(t, { delay: 15 }); await p.keyboard.press("Enter"); }
const hasMsg = (p, t) => p.locator(".chat-bubble", { hasText: t }).first().waitFor({ timeout: 8000 }).then(() => true, () => false);

for (const game of ["wordle", "connections"]) {
  const url = `${BASE}#/${game}?room=${rooms[game]}&mode=${game === "wordle" ? "versus" : "coop"}&p=3${game === "connections" ? "&d=medium" : ""}`;
  const A = await mk("Ryan", 390, 844, true), B = await mk("Partner", 1280, 860, false);
  await A.goto(url); await wait(2500); await B.goto(url); await wait(3000);
  await A.screenshot({ path: `${OUT}/${TAG}-${game}-390-closed.png` });
  // A (phone) sends, B (desktop, docked by default) sees it live
  await say(A, `hi from phone ${game}`);
  res[game + "_phone_to_desktop"] = await hasMsg(B, `hi from phone ${game}`);
  await say(B, `hello from laptop ${game}`);
  res[game + "_desktop_to_phone"] = await hasMsg(A, `hello from laptop ${game}`);
  await B.locator(".chat-chip", { hasText: "🔥" }).click();
  res[game + "_quick_chip"] = await hasMsg(A, "🔥");
  await wait(600);
  await A.screenshot({ path: `${OUT}/${TAG}-${game}-390-open.png` });
  await B.screenshot({ path: `${OUT}/${TAG}-${game}-1280.png` });
  if (game === "wordle") {
    // typing in chat must not type into the Wordle board (both directions)
    await say(A, "crane");
    await wait(500);
    const tiles = await A.locator(".w-tile.filled").count();
    res.wordle_chat_does_not_type_board = tiles === 0;
    // close sheet, type on physical keyboard -> board, not chat
    await A.locator(".chat-backdrop").click({ position: { x: 20, y: 20 } });
    await A.keyboard.type("hello");
    res.wordle_board_typing_after_close = (await A.locator(".w-tile.filled").count()) === 5;
    await openChat(A); res.wordle_chat_input_empty_after_board_typing = (await A.locator(".chat-input").inputValue()) === "";
    await A.locator(".chat-backdrop").click({ position: { x: 20, y: 20 } });
    // desktop: type in chat, board stays empty, then Enter sent message (not a guess)
    await B.locator(".chat-input").click(); await B.keyboard.type("adieu"); await B.keyboard.press("Enter");
    await wait(400); res.wordle_desktop_chat_isolated = (await B.locator(".w-tile.filled, .w-tile.revealed").count()) === 0;
  }
  // unread badge on the phone when closed
  if (await A.locator(".chat-panel").count()) await A.locator(".chat-backdrop").click({ position: { x: 20, y: 20 } });
  await say(B, `ping ${game}`);
  res[game + "_unread_badge"] = await A.locator(".chat-fab .chat-badge").waitFor({ timeout: 8000 }).then(() => true, () => false);
  await wait(400);
  await A.screenshot({ path: `${OUT}/${TAG}-${game}-390-badge.png` });
  // refresh -> history
  await A.reload(); await wait(3000); await openChat(A);
  res[game + "_history_after_refresh"] = await hasMsg(A, `hi from phone ${game}`) && await hasMsg(A, `ping ${game}`);
  // visual viewport: input visible
  await wait(600); const box = await A.locator(".chat-input").boundingBox();
  res[game + "_input_in_view"] = !!box && box.y + box.height <= 844;
  await A.context().close(); await B.context().close();
}
console.log(JSON.stringify(res, null, 1));
console.log("ROOMS", JSON.stringify(rooms));
console.log(Object.values(res).every(Boolean) ? "PASS" : "FAIL");
await browser.close();
