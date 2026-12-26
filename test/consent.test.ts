import { describe, expect, it } from "vitest";
import { api, env, fakeAI, json, registerAndLogin, setPremium, userIdFor } from "./helpers";

type H = Record<string, string>;
const setConsent = (headers: H, ai_consent: boolean) => api("/user/me", { method: "PATCH", json: { ai_consent }, headers });
const newSession = async (headers: H) => (await json(await api("/chat/sessions", { method: "POST", headers }))).id as number;
const products = [{ title: "A" }, { title: "B" }];
const report = (headers: H, body: object) => api("/chat/reports", { method: "POST", json: body, headers });

describe("AI consent", () => {
  it("sends nothing to the AI and uses no quota until the user agrees", async () => {
    const fake = fakeAI();
    const headers = await registerAndLogin("new@example.com", "secret123", "Ada", false);
    await setPremium("new@example.com");
    expect((await json(await api("/user/me", { headers }))).ai_consent).toBe(false);
    const sid = await newSession(headers);

    for (const [path, body] of [
      [`/chat/agent/${sid}`, { message: "phone" }],
      [`/chat/agent/${sid}/stream`, { message: "phone" }],
      ["/chat/compare", { products }],
    ] as const) {
      const r = await api(path, { method: "POST", json: body, headers });
      expect(r.status).toBe(403);
      expect((await json(r)).code).toBe("ai_consent_required");
    }
    expect(fake.calls).toHaveLength(0);
    expect((await json(await api("/user/me", { headers }))).usage_today).toBe(0);
    expect(await json(await api(`/chat/agent/${sid}/messages`, { headers }))).toEqual([]);

    expect((await json(await setConsent(headers, true))).ai_consent).toBe(true);
    expect((await api(`/chat/agent/${sid}`, { method: "POST", json: { message: "phone" }, headers })).status).toBe(200);
  });

  it("can be withdrawn, and other profile changes leave it alone", async () => {
    fakeAI();
    const headers = await registerAndLogin();
    const r = await api("/user/me", { method: "PATCH", json: { language: "en", ai_consent: null }, headers });
    expect((await json(r)).ai_consent).toBe(true);
    expect((await json(await setConsent(headers, false))).ai_consent).toBe(false);
    const sid = await newSession(headers);
    expect((await api(`/chat/agent/${sid}`, { method: "POST", json: { message: "phone" }, headers })).status).toBe(403);
  });
});

describe("answer reports", () => {
  it("stores the report, even after consent was withdrawn", async () => {
    const headers = await registerAndLogin();
    await setConsent(headers, false);
    const r = await report(headers, { source: "chat", reason: "wrong", comment: "  Wrong price ", answer: "Buy phone A" });
    expect(r.status).toBe(204);
    const row = await env.DB.prepare("SELECT * FROM answer_reports WHERE user_id = ?").bind(await userIdFor()).first<any>();
    expect(row).toMatchObject({ source: "chat", reason: "wrong", comment: "Wrong price", answer: "Buy phone A", status: "open" });
  });

  it("requires sign-in and a valid reason", async () => {
    expect((await report({}, { source: "chat", reason: "wrong", answer: "x" })).status).toBe(401);
    const headers = await registerAndLogin();
    expect((await report(headers, { source: "chat", reason: "nope", answer: "x" })).status).toBe(422);
    expect((await report(headers, { source: "chat", reason: "wrong", answer: " " })).status).toBe(422);
  });

  it("is deleted with the account", async () => {
    const headers = await registerAndLogin();
    await report(headers, { source: "compare", reason: "other", answer: "x" });
    await api("/user/me", { method: "DELETE", headers });
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM answer_reports").first<{ n: number }>())!.n).toBe(0);
  });
});
