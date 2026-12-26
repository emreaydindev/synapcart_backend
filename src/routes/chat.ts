import { Hono } from "hono";
import type { AppEnv, Ctx } from "../context";
import { rateLimit, requireAiConsent, requirePremium, requireUser, requireVerifiedEmail } from "../context";
import type { MessageRow, SessionRow, UserRow } from "../db";
import { ApiError, historyLocked, notFound, quotaExceeded } from "../lib/errors";
import { nowIso } from "../lib/time";
import { parseJson, schemas } from "../lib/validation";
import { ERROR_MESSAGES, defaultDeps, localized, runAgent, streamAgent, type AgentEvent, type AgentInput } from "../services/agent";
import {
  DEFAULT_SESSION_TITLE,
  getOwnedSession,
  isSessionLocked,
  loadHistory,
  messageResponse,
  saveMessage,
} from "../services/chat";
import { GeminiError, compareProducts } from "../services/gemini";
import { getLimits, refundMessage, takeMessage, type PlanLimits } from "../services/plan";

const chat = new Hono<AppEnv>();
chat.use("*", requireUser);

const sessionResponse = (s: SessionRow, locked = false) => ({ ...s, locked });

function sessionId(c: Ctx): number {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(422, "Geçersiz alan: session_id");
  return id;
}

async function requireSession(c: Ctx, id: number): Promise<SessionRow> {
  const session = await getOwnedSession(c.env.DB, id, c.var.user.id);
  if (!session) throw notFound("Oturum bulunamadı.");
  return session;
}

async function requireUnlocked(c: Ctx, session: SessionRow, limits: PlanLimits) {
  if (await isSessionLocked(c.env.DB, session, limits.maxSessions)) throw historyLocked();
}

/**
 * Shared by both agent routes: ownership, history lock, then take one message from the
 * quota and save the question. A 404 or locked session costs no quota.
 */
async function startAgentTurn(c: Ctx, message: string): Promise<{ id: number; input: AgentInput }> {
  const user: UserRow = c.var.user;
  const limits = getLimits(c.env, user);
  const id = sessionId(c);
  const session = await requireSession(c, id);
  await requireUnlocked(c, session, limits);
  // History is loaded *before* the new message is saved so it isn't duplicated.
  const input: AgentInput = {
    question: message,
    history: await loadHistory(c.env.DB, id),
    userName: user.full_name || "",
    language: user.language || "tr",
    currency: user.currency || "TRY",
    maxProducts: limits.maxProducts,
    analystModel: limits.analystModel,
  };
  if (!(await takeMessage(c.env.DB, user.id, limits.dailyMessages))) throw quotaExceeded(limits.dailyMessages);
  await saveMessage(c.env.DB, id, "user", message);
  return { id, input };
}

// --- Sessions ---

/** Newest first. On the free plan, sessions past the most recent 10 are `locked`. */
chat.get("/sessions", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM chat_sessions WHERE user_id = ? ORDER BY id DESC")
    .bind(c.var.user.id)
    .all<SessionRow>();
  const max = getLimits(c.env, c.var.user).maxSessions;
  return c.json(results.map((s, i) => sessionResponse(s, max !== null && i >= max)));
});

chat.post("/sessions", rateLimit("AGENT_LIMITER", "sessions"), async (c) => {
  const row = await c.env.DB.prepare("INSERT INTO chat_sessions (user_id, title, created_at) VALUES (?, ?, ?) RETURNING *")
    .bind(c.var.user.id, DEFAULT_SESSION_TITLE, nowIso())
    .first<SessionRow>();
  return c.json(sessionResponse(row!));
});

chat.patch("/sessions/:id", async (c) => {
  const body = await parseJson(c, schemas.sessionUpdate);
  const session = await requireSession(c, sessionId(c));
  const row = await c.env.DB.prepare("UPDATE chat_sessions SET title = ? WHERE id = ? RETURNING *")
    .bind(body.title.trim(), session.id)
    .first<SessionRow>();
  return c.json(sessionResponse(row!));
});

chat.delete("/sessions/:id", async (c) => {
  const session = await requireSession(c, sessionId(c));
  await c.env.DB.prepare("DELETE FROM chat_sessions WHERE id = ?").bind(session.id).run();
  return c.body(null, 204);
});

chat.get("/agent/:id/messages", async (c) => {
  const session = await requireSession(c, sessionId(c));
  await requireUnlocked(c, session, getLimits(c.env, c.var.user));
  const { results } = await c.env.DB.prepare("SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC")
    .bind(session.id)
    .all<MessageRow>();
  return c.json(results.map(messageResponse));
});

// --- Agent ---

chat.post("/agent/:id", requireVerifiedEmail, requireAiConsent, rateLimit("AGENT_LIMITER", "agent"), async (c) => {
  const body = await parseJson(c, schemas.chat);
  const { id, input } = await startAgentTurn(c, body.message);
  let result: AgentEvent;
  try {
    result = await runAgent(c.env, input, defaultDeps);
  } catch (e) {
    console.error(`Agent run failed (session=${id})`, (e as Error).message);
    await refundMessage(c.env.DB, c.var.user.id);
    throw new ApiError(502, localized(ERROR_MESSAGES, c.var.user.language));
  }
  const analysis = result.analysis ?? "";
  const products = result.status === "completed" ? (result.products ?? []) : [];
  await saveMessage(c.env.DB, id, "assistant", analysis, products);
  return c.json({ status: result.status, analysis, products });
});

const sse = (event: object) => `data: ${JSON.stringify(event)}\n\n`;

chat.post("/agent/:id/stream", requireVerifiedEmail, requireAiConsent, rateLimit("AGENT_LIMITER", "agent"), async (c) => {
  const body = await parseJson(c, schemas.chat);
  const { id, input } = await startAgentTurn(c, body.message);
  const { id: userId, language } = c.var.user;
  const { env } = c;
  const encoder = new TextEncoder();
  let connected = true;
  let answer: Promise<void> = Promise.resolve();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: object) => {
        if (connected) controller.enqueue(encoder.encode(sse(event)));
      };
      answer = (async () => {
        try {
          let final: AgentEvent | null = null;
          for await (const event of streamAgent(env, input, defaultDeps)) {
            if (event.status === "completed" || event.status === "out_of_scope") final = event;
            send(event);
          }
          if (final?.analysis) await saveMessage(env.DB, id, "assistant", final.analysis, final.products);
        } catch (e) {
          console.error(`Agent stream failed (session=${id})`, (e as Error).message);
          await refundMessage(env.DB, userId);
          send({ status: "error", analysis: localized(ERROR_MESSAGES, language) });
        }
        if (connected) controller.close();
      })();
    },
    cancel() {
      connected = false;
    },
  });
  // If the user leaves mid-answer, finish and save it so it is in the history when they return.
  c.executionCtx.waitUntil(answer);
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" },
  });
});

// --- Comparison (premium) ---

const COMPARE_ERROR: Record<string, string> = {
  tr: "Karşılaştırma şu an yapılamadı, lütfen birazdan tekrar dene.",
  en: "The comparison couldn't be made right now, please try again shortly.",
};

/** Structured pros/cons per product plus a verdict, in the user's language. */
chat.post("/compare", requirePremium, requireAiConsent, rateLimit("AGENT_LIMITER", "agent"), async (c) => {
  const body = await parseJson(c, schemas.compare);
  const user = c.var.user;
  const products = body.products;
  let data;
  try {
    data = await compareProducts(c.env, products, {
      currency: user.currency || "TRY",
      language: user.language || "tr",
      model: getLimits(c.env, user).analystModel,
    });
  } catch (e) {
    if (!(e instanceof GeminiError)) throw e;
    console.error("Comparison failed", e.message);
    throw new ApiError(502, localized(COMPARE_ERROR, user.language));
  }
  const raw = Array.isArray(data.items) ? data.items : [];
  // One item per requested product, in order, even if the model returned fewer.
  const items = products.map((p, i) => {
    const r = raw[i] && typeof raw[i] === "object" ? raw[i] : {};
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter(Boolean).map(String) : []);
    return { title: p.title, link: p.link ?? null, pros: strs(r.pros).slice(0, 4), cons: strs(r.cons).slice(0, 3) };
  });
  const best = Number.isInteger(data.best_index) && data.best_index! >= 0 && data.best_index! < products.length ? data.best_index : null;
  return c.json({ items, verdict: String(data.verdict ?? ""), best_index: best });
});

// --- Reports ---

/** Stores an AI answer the user flagged. CLAUDE.md says how to list them. */
chat.post("/reports", rateLimit("AGENT_LIMITER", "report"), async (c) => {
  const body = await parseJson(c, schemas.answerReport);
  const { meta } = await c.env.DB.prepare(
    "INSERT INTO answer_reports (user_id, source, reason, comment, answer, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(c.var.user.id, body.source, body.reason, body.comment, body.answer, nowIso())
    .run();
  console.log(`Answer report #${meta.last_row_id} (${body.source}, ${body.reason})`);
  return c.body(null, 204);
});

export default chat;
