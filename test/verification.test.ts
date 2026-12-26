import { describe, expect, it } from "vitest";
import { outbox, type OutgoingEmail } from "../src/services/email";
import { api, env, fakeAI, json, registerAndLogin, setPremium } from "./helpers";

function captureEmails() {
  const sent: OutgoingEmail[] = [];
  outbox.capture = (m) => void sent.push(m);
  return sent;
}
const tokenFrom = (m: OutgoingEmail) => decodeURIComponent(/token=([^\s"&]+)/.exec(m.text)![1]);
const verify = (token: string) => api("/auth/verify-email", { method: "POST", json: { token } });
const unverified = (email = "user@example.com") => registerAndLogin(email, "secret123", "Ada", true, false);
const me = async (headers: Record<string, string>) => json(await api("/user/me", { headers }));

async function ask(headers: Record<string, string>, overrides = {}) {
  const sid = (await json(await api("/chat/sessions", { method: "POST", headers }))).id;
  return api(`/chat/agent/${sid}`, { method: "POST", json: { message: "phone" }, headers }, overrides);
}

describe("email verification", () => {
  it("blocks the assistant until the emailed link is confirmed", async () => {
    const fake = fakeAI();
    const sent = captureEmails();
    const headers = await unverified();
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("https://synapcart.emreaydin.dev/verify-email?token=");
    expect((await me(headers)).needs_email_verification).toBe(true);

    const blocked = await ask(headers);
    expect(blocked.status).toBe(403);
    expect((await json(blocked)).code).toBe("email_unverified");
    expect(fake.calls).toHaveLength(0);

    const token = tokenFrom(sent[0]);
    expect((await verify("wrong")).status).toBe(400);
    expect((await verify(token)).status).toBe(200);
    expect((await verify(token)).status).toBe(200); // a second tap is harmless
    expect((await me(headers)).needs_email_verification).toBe(false);
    expect((await ask(headers)).status).toBe(200);
  });

  it("rejects an expired link", async () => {
    const sent = captureEmails();
    await unverified();
    await env.DB.prepare("UPDATE users SET verify_token_expires = '2020-01-01T00:00:00.000Z'").run();
    expect((await verify(tokenFrom(sent[0]))).status).toBe(400);
  });

  it("sends the link again, but not twice within two minutes", async () => {
    const sent = captureEmails();
    const headers = await unverified();
    const resend = () => api("/user/me/verify-email", { method: "POST", headers });
    expect((await resend()).status).toBe(204);
    expect(sent).toHaveLength(1);
    await env.DB.prepare("UPDATE users SET verify_token_expires = ?").bind(new Date(Date.now() + 3_600_000).toISOString()).run();
    expect((await resend()).status).toBe(204);
    expect(sent).toHaveLength(2);
  });

  it("creates the account when the email fails, and lets the user retry", async () => {
    outbox.capture = () => {
      throw new Error("email down");
    };
    const headers = await unverified();
    expect((await api("/user/me/verify-email", { method: "POST", headers })).status).toBe(502);
    const sent = captureEmails();
    expect((await api("/user/me/verify-email", { method: "POST", headers })).status).toBe(204);
    expect(sent).toHaveLength(1);
  });

  it("does not hold back Premium users, and can be switched off", async () => {
    fakeAI();
    const headers = await unverified();
    expect((await ask(headers, { REQUIRE_EMAIL_VERIFICATION: "false" })).status).toBe(200);
    expect((await ask(headers)).status).toBe(403);
    await setPremium();
    expect((await ask(headers)).status).toBe(200);
  });

  it("counts a password reset as proof of the address", async () => {
    const sent = captureEmails();
    await unverified();
    await api("/auth/forgot-password", { method: "POST", json: { email: "user@example.com" } });
    await api("/auth/reset-password", { method: "POST", json: { token: tokenFrom(sent[1]), new_password: "newpass123" } });
    const row = await env.DB.prepare("SELECT email_verified_at FROM users").first<{ email_verified_at: string | null }>();
    expect(row!.email_verified_at).not.toBeNull();
  });
});

describe("email language", () => {
  it("writes to English users in English, with links to the English pages", async () => {
    const sent = captureEmails();
    await api("/auth/register", { method: "POST", json: { email: "en@example.com", password: "secret123", name: "Al", language: "en" } });
    await api("/auth/forgot-password", { method: "POST", json: { email: "en@example.com" } });
    await api("/auth/delete-request", { method: "POST", json: { email: "en@example.com" } });
    expect(sent.map((m) => m.subject)).toEqual([
      "SynapCart - Verify your email",
      "SynapCart - Reset your password",
      "SynapCart - Confirm account deletion",
    ]);
    for (const [i, page] of ["verify-email", "reset-password", "delete-account"].entries()) {
      expect(sent[i].html).toContain(`https://synapcart.emreaydin.dev/en/${page}?token=`);
      expect(sent[i].html).toContain('<html lang="en">');
      expect(sent[i].html + sent[i].text).not.toMatch(/[çğışÇĞİŞ]/);
    }
  });

  it("ignores an unknown language at sign-up", async () => {
    const r = await api("/auth/register", { method: "POST", json: { email: "x@example.com", password: "secret123", name: "X", language: "xx" } });
    expect(r.status).toBe(201);
    expect((await json(r)).language).toBe("tr");
  });
});
