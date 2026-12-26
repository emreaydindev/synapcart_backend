import { describe, expect, it } from "vitest";
import { translate } from "../src/lib/i18n";
import { api, env, json, registerAndLogin, setPremium } from "./helpers";

const sources = import.meta.glob("../src/{app,context,lib/errors,lib/validation,routes/*}.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("message language", () => {
  it("has an English text for every Turkish message in the source", () => {
    const missing: string[] = [];
    let found = 0;
    for (const [file, code] of Object.entries(sources)) {
      // Comments may be in any language; object values like `tr: "…"` carry their own translations.
      const body = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/^\s*[a-z]{2}: ["`].*$/gm, "");
      for (const [, , text] of body.matchAll(/(["`])((?:(?!\1).)*[çğıöşüÇĞİÖŞÜâ](?:(?!\1).)*)\1/g)) {
        found++;
        const sample = text.replace(/\$\{[^}]*\}/g, "7");
        if (translate(sample, "en") === sample) missing.push(`${file}: ${text}`);
      }
    }
    expect(found).toBeGreaterThan(25);
    expect(missing).toEqual([]);
  });

  it("follows Accept-Language and stays Turkish without it", async () => {
    const login = async (headers = {}) =>
      (await json(await api("/auth/login", { method: "POST", json: { email: "a@b.com", password: "x" }, headers }))).detail;
    expect(await login()).toBe("Hatalı email veya şifre.");
    expect(await login({ "Accept-Language": "tr-TR,en;q=0.8" })).toBe("Hatalı email veya şifre.");
    expect(await login({ "Accept-Language": "en-US,tr;q=0.8" })).toBe("Wrong email or password.");
  });
});

describe("price alert limit", () => {
  it("allows ten alerts, and always lets existing ones change", async () => {
    const headers = await registerAndLogin();
    await setPremium();
    const ids: number[] = [];
    for (let i = 0; i < 11; i++) {
      ids.push((await json(await api("/favorites", { method: "POST", json: { title: `P${i}`, link: `https://p.example/${i}` }, headers }))).id);
    }
    const alert = (id: number, target_price: number | null, extra = {}) =>
      api(`/favorites/${id}`, { method: "PATCH", json: { target_price }, headers: { ...headers, ...extra } });
    const results = await Promise.all(ids.map((id) => alert(id, 10)));
    expect(results.map((r) => r.status).sort()).toEqual([...Array(10).fill(200), 409]);

    const { results: rows } = await env.DB.prepare("SELECT id, target_price FROM favorites ORDER BY id").all<any>();
    const over = rows.find((r) => r.target_price === null).id;
    const active = rows.find((r) => r.target_price !== null).id;
    const refused = await json(await alert(over, 10, { "Accept-Language": "en" }));
    expect(refused).toEqual({ detail: "You can have up to 10 price alerts. Remove one to add another.", code: "alert_limit" });
    expect((await alert(active, 5)).status).toBe(200);
    expect((await alert(active, null)).status).toBe(200);
    expect((await alert(over, 10)).status).toBe(200);
    expect((await alert(999_999, 10)).status).toBe(404);
  });
});

describe("app config", () => {
  it("tells the apps the oldest supported version", async () => {
    const r = await json(await api("/app-config", {}, { MIN_IOS_VERSION: "1.2.0", APPLE_APP_ID: "123" }));
    expect(r.ios).toEqual({ min_version: "1.2.0", store_url: "https://apps.apple.com/app/id123" });
    expect(r.android.min_version).toBe("1.0.0");
    expect((await json(await api("/app-config"))).ios.store_url).toBeNull();
  });
});
