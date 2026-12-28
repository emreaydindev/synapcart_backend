import { describe, expect, it } from "vitest";
import { isRestrictedProduct } from "../src/lib/restricted";
import { classifyMessage } from "../src/services/gemini";
import { searchProducts } from "../src/services/search";
import { api, env, fakeAI, json, jsonResponse, mockFetch, parseSse, registerAndLogin } from "./helpers";

const gemini = (text: string) => ({
  "https://generativelanguage.googleapis.com/": () => jsonResponse({ candidates: [{ content: { parts: [{ text }] } }] }),
});

describe("restricted products", () => {
  it.each([
    "Smirnoff Vodka 70 cl", "Jack Daniel's Whiskey", "Yeni Rakı 70cl", "Kırmızı Şarap 750 ml", "Efes Bira 50 cl",
    "Disposable Vape 600 puffs", "Elektronik Sigara Kiti", "ELEKTRONİK SİGARA", "Marlboro Cigarettes",
    "Av Tüfeği 12 Kalibre", "YENİ RAKI 70 CL", "Glock 9mm Pistol", "Biber Gazı", "Silicone Dildo",
  ])("blocks %s", (title) => expect(isRestrictedProduct(title)).toBe(true));

  it.each([
    "Viski Bardağı 6'lı 300 ml", "Whiskey Glass Set", "Su Tabancası", "Nerf Pistol", "Boya Tabancası", "Wine Red Dress",
    "Şarap Rengi Elbise", "Alkolsüz Bira 330 ml", "Mutfak Bıçağı Seti", "iPhone 17", "Virginia Woolf Kitap", "Gingerbread 500 ml Mug",
    "Bosch Isı Tabancası", "BOSCH ISI TABANCASI", "Beer Shampoo 400 ml", "Kot Pantolon",
  ])("allows %s", (title) => expect(isRestrictedProduct(title)).toBe(false));

  it("drops them from search results before applying the limit", async () => {
    mockFetch({
      "https://serpapi.com/": () =>
        jsonResponse({ shopping_results: ["Absolut Vodka 70 cl", "Mug", "Tray"].map((title) => ({ title, link: "https://x.example", extracted_price: 1 })) }),
    });
    expect((await searchProducts(env, "gift", "en", "USD", 2)).map((p) => p.title)).toEqual(["Mug", "Tray"]);
  });

  it.each([["restricted", "restricted"], ["'restricted'", "restricted"], ["Yes", "shopping"], ["no", "other"], ["?", "other"]])(
    "reads the router answer %s as %s",
    async (text, kind) => {
      mockFetch(gemini(text));
      expect(await classifyMessage(env, "q")).toBe(kind);
    },
  );

  it("refuses without searching", async () => {
    const fake = fakeAI();
    fake.restricted = true;
    const headers = await registerAndLogin();
    const sid = (await json(await api("/chat/sessions", { method: "POST", headers }))).id;
    const res = await api(`/chat/agent/${sid}/stream`, { method: "POST", json: { message: "vodka" }, headers });
    const events = parseSse(await res.text());
    expect(events.map((e) => e.status)).toEqual(["routing", "out_of_scope"]);
    expect(events.at(-1).analysis).toContain("alkol");
    expect(fake.calls.map((c) => c[0])).toEqual(["router"]);
  });
});
