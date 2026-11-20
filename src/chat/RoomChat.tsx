import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { getPlayer } from "../lib/player";
import { beep, playerColor } from "../lib/fx";
import { cleanMessage, makeThrottle, mergeMessages, unreadCount, chatTime, chatError, QUICK_REACTIONS, CHAT_MAX, type ChatMsg } from "./chatLogic";
import "./chat.css";

const WIDE = "(min-width: 1000px)";
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

function useMedia(q: string) {
  const [m, setM] = useState(() => typeof matchMedia !== "undefined" && matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q); const f = () => setM(mq.matches); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, [q]);
  return m;
}

/** Keeps --chat-kb (height hidden by the on-screen keyboard) and --chat-vh (visible height) up to date while the sheet is open. */
function useVisualViewport(active: boolean) {
  useEffect(() => {
    const vv = window.visualViewport; const root = document.documentElement;
    if (!active || !vv) return;
    const f = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      root.style.setProperty("--chat-kb", kb + "px"); root.style.setProperty("--chat-vh", vv.height + "px");
    };
    f(); vv.addEventListener("resize", f); vv.addEventListener("scroll", f);
    return () => { vv.removeEventListener("resize", f); vv.removeEventListener("scroll", f); root.style.removeProperty("--chat-kb"); root.style.removeProperty("--chat-vh"); };
  }, [active]);
}

/** Chat for a multiplayer room. Render it only when there is a room (never in solo play). */
/** fab="top" parks the phone chat button in the header row (Wordle: the bottom-right corner is the ⌫ key). */
export default function RoomChat({ room, fab = "bottom" }: { room: string; fab?: "bottom" | "top" }) {
  const me = getPlayer() || "Anonymous";
  const wide = useMedia(WIDE);
  const seenKey = `gm_chat_seen_${room}`;
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [open, setOpen] = useState(() => matchMedia(WIDE).matches && lsGet("gm_chat_dock") !== "closed");
  const [muted, setMuted] = useState(() => lsGet("gm_chat_mute") === "1");
  const [seen, setSeen] = useState(() => Number(lsGet(seenKey) || 0));
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<ChatMsg | null>(null);
  const [live, setLive] = useState(false);
  const throttle = useMemo(() => makeThrottle(5, 10_000), []);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open); openRef.current = open;
  const mutedRef = useRef(muted); mutedRef.current = muted;
  const sheet = open && !wide;
  useVisualViewport(sheet);

  // History + live feed (server pushes each stored message to topic chat-<room>).
  useEffect(() => {
    if (!supabase) return;
    const sb = supabase; let cancelled = false;
    const load = () => sb.rpc("chat_history", { p_room: room }).then(({ data }) => { if (!cancelled && data) setMsgs((m) => mergeMessages(m, data as ChatMsg[])); });
    const ch = sb.channel(`chat-${room}`)
      .on("broadcast", { event: "msg" }, ({ payload }: { payload: ChatMsg }) => {
        if (!payload || typeof payload.id !== "number" || typeof payload.body !== "string") return;
        setMsgs((m) => mergeMessages(m, [payload]));
        if (payload.player !== (getPlayer() || "Anonymous") && !openRef.current && !mutedRef.current) {
          beep("tap"); setPreview(payload);
        }
      })
      .subscribe((s) => { setLive(s === "SUBSCRIBED"); if (s === "SUBSCRIBED") load(); }); // (re)load on every (re)connect to fill gaps
    load();
    return () => { cancelled = true; sb.removeChannel(ch); };
  }, [room]);

  useEffect(() => { if (!preview) return; const t = setTimeout(() => setPreview(null), 3500); return () => clearTimeout(t); }, [preview]);

  // Mark everything read while open.
  const lastId = msgs.length ? msgs[msgs.length - 1].id : 0;
  useEffect(() => { if (open && lastId > seen) { setSeen(lastId); lsSet(seenKey, String(lastId)); } }, [open, lastId, seen, seenKey]);
  const unread = open ? 0 : unreadCount(msgs, me, seen);

  // Auto-scroll to newest when near the bottom (or when it's my message / just opened).
  const stick = useRef(true);
  useEffect(() => {
    const el = listRef.current; if (!el) return;
    const mine = msgs.length && msgs[msgs.length - 1].player === me;
    if (stick.current || mine) el.scrollTop = el.scrollHeight;
  }, [msgs, open, me]);
  const onScroll = () => { const el = listRef.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; };

  const setOpenP = useCallback((o: boolean) => {
    setOpen(o); setPreview(null); stick.current = true;
    if (matchMedia(WIDE).matches) lsSet("gm_chat_dock", o ? "open" : "closed");
  }, []);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !matchMedia(WIDE).matches) setOpenP(false); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [open, setOpenP]);

  const send = async (raw: string, fromInput: boolean) => {
    const body = cleanMessage(raw);
    if (!body || !supabase) return;
    if (!throttle.tryTake()) { setErr(`Slow down a sec — try again in ${Math.ceil(throttle.waitMs() / 1000)}s`); return; }
    setErr(null);
    if (fromInput) setText("");
    const { data, error } = await supabase.rpc("chat_send", { p_room: room, p_player: getPlayer() || "Anonymous", p_text: body });
    if (error || !data) { setErr(chatError(error?.message)); if (fromInput) setText(raw); return; }
    stick.current = true;
    setMsgs((m) => mergeMessages(m, [data as ChatMsg]));
  };

  const toggleMute = () => { const n = !muted; setMuted(n); lsSet("gm_chat_mute", n ? "1" : "0"); };

  // Swipe the sheet's handle down to close.
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const onDown = (e: React.PointerEvent) => { if (wide) return; drag.current = { y: e.clientY, dy: 0 }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current || !sheetRef.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y);
    sheetRef.current.style.transition = "none"; sheetRef.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const onUp = () => {
    const d = drag.current; drag.current = null; const el = sheetRef.current; if (!d || !el) return;
    el.style.transition = ""; el.style.transform = "";
    if (d.dy > 80) setOpenP(false);
  };

  const panel = (
    <div ref={sheetRef} className={`chat-panel ${wide ? "docked" : "sheet"}`} role="dialog" aria-label="Room chat"
      // keep chat keystrokes out of the game (Wordle listens on window)
      onKeyDown={(e) => { if (e.key !== "Escape") e.nativeEvent.stopPropagation(); }}>
      <div className="chat-head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        {!wide && <span className="chat-grip" aria-hidden />}
        <strong>Chat</strong>
        <span className={`chat-live ${live ? "on" : ""}`} title={live ? "Connected" : "Connecting…"} />
        <span className="chat-spacer" />
        <button className="chat-icon" onPointerDown={(e) => e.stopPropagation()} onClick={toggleMute} aria-pressed={muted}
          title={muted ? "Unmute chat alerts" : "Mute chat alerts"} aria-label={muted ? "Unmute chat alerts" : "Mute chat alerts"}>{muted ? "🔕" : "🔔"}</button>
        <button className="chat-icon" onPointerDown={(e) => e.stopPropagation()} onClick={() => setOpenP(false)} aria-label={wide ? "Collapse chat" : "Close chat"}>{wide ? "›" : "✕"}</button>
      </div>
      <div className="chat-list" ref={listRef} onScroll={onScroll} aria-live="polite">
        {msgs.length === 0 && <p className="chat-empty">No messages yet. Say hi 👋</p>}
        {msgs.map((m, i) => {
          const mine = m.player === me; const prev = msgs[i - 1];
          const head = !prev || prev.player !== m.player || +new Date(m.created_at) - +new Date(prev.created_at) > 5 * 60_000;
          return (
            <div key={m.id} className={`chat-msg ${mine ? "mine" : ""} ${head ? "head" : ""}`}>
              {head && <div className="chat-meta">{!mine && <span className="chat-name" style={{ color: playerColor(m.player) }}>{m.player}</span>}<span className="chat-time">{chatTime(m.created_at)}</span></div>}
              <div className="chat-bubble" style={mine ? undefined : { borderLeftColor: playerColor(m.player) }}>{m.body}</div>
            </div>
          );
        })}
      </div>
      <div className="chat-quick">
        {QUICK_REACTIONS.map((q) => <button key={q} className="chat-chip" onClick={() => send(q, false)}>{q}</button>)}
      </div>
      {err && <div className="chat-err" role="alert">{err}</div>}
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); send(text, true); }}>
        <input ref={inputRef} className="chat-input" value={text} maxLength={CHAT_MAX} placeholder="Message…" enterKeyHint="send"
          autoComplete="off" autoCorrect="on" aria-label="Chat message" onChange={(e) => { setText(e.target.value); if (err) setErr(null); }} />
        <button className="chat-send" type="submit" disabled={!cleanMessage(text)} aria-label="Send">➤</button>
      </form>
    </div>
  );

  if (wide) return open ? panel : (
    <button className="chat-tab" onClick={() => setOpenP(true)} aria-label={`Open chat${unread ? `, ${unread} unread` : ""}`}>
      💬 Chat {unread > 0 && <span className="chat-badge">{unread > 9 ? "9+" : unread}</span>}
    </button>
  );
  return (
    <>
      {!open && preview && <button className={`chat-preview ${fab}`} onClick={() => setOpenP(true)}><b style={{ color: playerColor(preview.player) }}>{preview.player}:</b> {preview.body}</button>}
      {!open && (
        <button className={`chat-fab ${fab}`} onClick={() => setOpenP(true)} aria-label={`Open chat${unread ? `, ${unread} unread` : ""}`}>
          💬{unread > 0 && <span className="chat-badge">{unread > 9 ? "9+" : unread}</span>}
        </button>
      )}
      {open && <div className="chat-backdrop" onClick={() => setOpenP(false)} />}
      {open && panel}
    </>
  );
}
