/**
 * Client for the streaming /api/chat endpoint. Parses Server-Sent Events into a
 * message list the UI can render live, and persists the conversation on device.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { visitorHeaders, type CallRecord } from "./api";
import { readConversations, saveConversation, titleFrom, type Conversation } from "./conversations";
import { getHoldings } from "./holdings";
import { useMopaoWallet } from "./mopao-wallet";
import { createId } from "./ids";
import { holderHeaders } from "../components/analyst/HolderAccess";

/** Shown when MOPAO's server-managed Analyst service is unavailable. */
export const NO_KEY_MESSAGE = "The MOPAO Analyst service is unavailable right now. Please try again later.";

export interface Step {
  name: string;
  input?: unknown;
  ok?: boolean;
  ms?: number;
  summary?: string;
  /** Structured result for chartable tools (analyze_series, histories, liquidations). */
  data?: unknown;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  steps: Step[];
  calls: CallRecord[];
  followups?: string[];
  usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number | null };
  error?: string;
  done?: boolean;
  /** A buy Mopao AI prepared; the card asks for the final tap. Only the server's fixed order reply sets it. */
  perps?: { symbol: string; side: "long" | "short"; entry: [number, number]; stop: number; tp1: number; tp2: number; maxLeverage: number; interval?: string };
  buy?: { chain: string; token: string; usd: number; symbol: string; side?: "sell"; percent?: number; trigger?: { kind: "below" | "above"; price: number } };
}

/** Strip a trailing (possibly partial) followups block from streamed text before display. */
export function displayText(text: string): string {
  return text.replace(/<followups>[\s\S]*$/i, "").replace(/<followup?s?$/i, "").trimEnd();
}

function newConversation(): Conversation {
  const now = new Date().toISOString();
  return { id: createId(), title: "New conversation", sessionId: null, createdAt: now, updatedAt: now, messages: [] };
}

export function useChat(initialId?: string | null) {
  // Public addresses, so "check my portfolio" can read balances.
  const mopaoWallet = useMopaoWallet();
  const wallets = useRef<{ evm?: string; sol?: string }>({});
  wallets.current = { evm: mopaoWallet.evmAddress || undefined, sol: mopaoWallet.solAddress || undefined };
  const [conv, setConv] = useState<Conversation>(() => {
    if (initialId) {
      const found = readConversations().find((c) => c.id === initialId);
      if (found) return found;
    }
    return newConversation();
  });
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const requestBusy = useRef(false);
  const convRef = useRef(conv);
  convRef.current = conv;

  const patchLast = useCallback((fn: (m: ChatMessage) => ChatMessage) => {
    setConv((prev) => {
      if (prev.messages.length === 0) return prev;
      const messages = prev.messages.slice();
      messages[messages.length - 1] = fn(messages[messages.length - 1]);
      return { ...prev, messages };
    });
  }, []);

  // Persist whenever a turn completes.
  useEffect(() => {
    const last = conv.messages[conv.messages.length - 1];
    if (conv.messages.length > 0 && last?.done) saveConversation({ ...conv, updatedAt: new Date().toISOString() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.messages.length, conv.messages[conv.messages.length - 1]?.done]);

  const send = useCallback(
    async (question: string) => {
      if (requestBusy.current || !question.trim()) return;
      requestBusy.current = true;
      setBusy(true);
      const cur = convRef.current;
      const transcript = cur.messages.filter((m) => m.done !== false && m.text).map((m) => ({ role: m.role, text: m.role === "assistant" ? displayText(m.text) : m.text }));
      setConv((prev) => ({
        ...prev,
        title: prev.messages.length === 0 ? titleFrom(question) : prev.title,
        messages: [...prev.messages, { role: "user", text: question, steps: [], calls: [], done: true }, { role: "assistant", text: "", steps: [], calls: [] }],
      }));
      const ctrl = new AbortController();
      abort.current = ctrl;
      let pendingText = "";
      let pendingThinking = "";
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const flushStream = () => {
        if (flushTimer) clearTimeout(flushTimer);
        flushTimer = null;
        const textDelta = pendingText;
        const thinkingDelta = pendingThinking;
        pendingText = "";
        pendingThinking = "";
        if (!textDelta && !thinkingDelta) return;
        patchLast((m) => ({
          ...m,
          ...(textDelta ? { text: m.text + textDelta } : {}),
          ...(thinkingDelta ? { thinking: ((m.thinking ?? "") + thinkingDelta).slice(-800) } : {}),
        }));
      };
      const scheduleStreamFlush = () => {
        if (flushTimer === null) flushTimer = setTimeout(flushStream, 80);
      };
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json", ...visitorHeaders(), ...holderHeaders() },
          body: JSON.stringify({ requestId: createId(), sessionId: cur.sessionId, message: question, history: transcript, portfolio: getHoldings(), wallets: wallets.current }),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `Request failed (${res.status})`);
        if (!res.body) throw new Error("The answer stream is unavailable. Please retry.");
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const chunk = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            let event = "message";
            let data = "";
            for (const line of chunk.split("\n")) {
              if (line.startsWith("event:")) event = line.slice(6).trim();
              else if (line.startsWith("data:")) data += line.slice(5).trim();
            }
            if (!data) continue;
            const e = JSON.parse(data);
            switch (event) {
              case "session":
                setConv((prev) => ({ ...prev, sessionId: e.sessionId }));
                break;
              case "text":
                pendingText += String(e.delta ?? "");
                scheduleStreamFlush();
                break;
              case "thinking":
                pendingThinking += String(e.delta ?? "");
                scheduleStreamFlush();
                break;
              case "tool_call":
                patchLast((m) => ({ ...m, steps: [...m.steps, { name: e.name, input: e.input }] }));
                break;
              case "tool_result":
                patchLast((m) => {
                  const steps = m.steps.slice();
                  const i = steps.findIndex((s) => s.name === e.name && s.ok === undefined);
                  if (i >= 0) steps[i] = { ...steps[i], ok: e.ok, ms: e.ms, summary: e.summary, data: e.data };
                  return { ...m, steps };
                });
                break;
              case "api_call":
                patchLast((m) => ({ ...m, calls: [...m.calls, e.record] }));
                break;
              case "buy":
                patchLast((m) => ({ ...m, buy: { chain: String(e.chain), token: String(e.token), usd: Number(e.usd), symbol: String(e.symbol), ...(e.side === "sell" && Number(e.percent) > 0 && Number(e.percent) <= 100 ? { side: "sell" as const, percent: Number(e.percent) } : {}), ...(e.trigger && (e.trigger.kind === "below" || e.trigger.kind === "above") && Number(e.trigger.price) > 0 ? { trigger: { kind: e.trigger.kind as "below" | "above", price: Number(e.trigger.price) } } : {}) } }));
                break;
              case "perps":
                if (Array.isArray(e.entry) && (e.side === "long" || e.side === "short") && typeof e.symbol === "string") patchLast((m) => ({ ...m, perps: { symbol: e.symbol, side: e.side, entry: [Number(e.entry[0]), Number(e.entry[1])], stop: Number(e.stop), tp1: Number(e.tp1), tp2: Number(e.tp2), interval: typeof e.interval === "string" ? e.interval : undefined, maxLeverage: Number(e.maxLeverage) } }));
                break;
              case "done":
                flushStream();
                patchLast((m) => ({ ...m, text: e.text || m.text, followups: e.followups ?? [], usage: e.usage, done: true }));
                break;
              case "error":
                flushStream();
                patchLast((m) => ({ ...m, error: e.message, done: true }));
                break;
            }
          }
        }
        flushStream();
        patchLast((m) => (m.done ? m : { ...m, done: true }));
      } catch (err) {
        flushStream();
        if ((err as Error).name !== "AbortError") patchLast((m) => ({ ...m, error: (err as Error).message, done: true }));
        else patchLast((m) => ({ ...m, done: true }));
      } finally {
        requestBusy.current = false;
        setBusy(false);
        window.dispatchEvent(new Event("mopao:chat-done"));
        abort.current = null;
        window.dispatchEvent(new Event("mopao:holder-quota-updated"));
      }
    },
    [busy, patchLast],
  );

  const stop = useCallback(() => abort.current?.abort(), []);

  const reset = useCallback(() => {
    const id = convRef.current.sessionId;
    setConv(newConversation());
    if (id) fetch(`/api/session/${id}`, { method: "DELETE" }).catch(() => undefined);
  }, []);

  /** Re-send the last question after a failed answer. */
  const retry = useCallback(() => {
    const msgs = convRef.current.messages;
    const lastUser = [...msgs].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    setConv((prev) => ({ ...prev, messages: prev.messages.slice(0, prev.messages.length - 2) }));
    setTimeout(() => void send(lastUser.text), 0);
  }, [send]);

  const open = useCallback((id: string) => {
    const found = readConversations().find((c) => c.id === id);
    if (found) setConv(found);
  }, []);

  return { conversation: conv, messages: conv.messages, busy, send, stop, reset, open, retry };
}
