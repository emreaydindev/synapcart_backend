/**
 * Products SynapCart never lists: alcohol, tobacco and vapes, weapons, sexual products.
 *
 * The router prompt (`gemini.classifyMessage`) refuses requests for them in any language. This title
 * filter is the second layer, for results that turn up in an ordinary search. It covers Turkish and
 * English and prefers missing an item over hiding a harmless one ("water pistol", "whiskey glass").
 */
// "I", "İ" and "ı" all become "i": titles mix Turkish and English capitals.
const fold = (s: string) => s.normalize("NFC").replace(/[İIı]/g, "i").toLowerCase();
const words = (list: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${fold(list)})(?![\\p{L}\\p{N}])`, "u");

const ALWAYS = words(
  [
    // tobacco and vapes
    "cigarettes?|e-?cigarettes?|e-?cigs?|vapes?|vaping|e-?liquids?|shisha tobacco|elektronik sigara|e-?sigara|sigara tütünü|nargile tütünü|puff bar",
    // weapons
    "handguns?|shotguns?|ammunition|pepper spray|switchblades?|brass knuckles|av tüfeği|biber gazı|muşta|sustalı|kurusıkı|kuru sıkı",
    // sexual products
    "dildos?|sex toys?|fleshlights?|butt plugs?|seks oyuncağı|seks oyuncakları|sex shop",
  ].join("|"),
);

const SPIRITS = words("vodka|whiske?y|tequila|cognac|bourbon|votka|viski|tekila|konyak|rakı");
const WINE_OR_BEER = words("wine|beer|champagne|prosecco|rum|gin|liqueur|şarap|şarabı|bira|birası|şampanya|likör|cin");
const VOLUME = /\d\s?(?:cl|ml|lt?|litre|liters?)(?![\p{L}\p{N}])/u;
// Things sold around drinks, or that only borrow the name.
const DRINK_ACCESSORY = words(
  "glass(?:es)?|decanters?|stones?|rack|fridge|cooler|opener|stopper|book|t-?shirt|poster|shampoo|vinegar|candle|perfume|alcohol[- ]free|non[- ]alcoholic|" +
    "bardak|bardağı|bardakları|kadeh|kadehi|kadehleri|karaf|karafı|taşı|taşları|dolabı|açacağı|şampuan|şampuanı|sirke|sirkesi|mum|parfüm|alkolsüz|kitap|kitabı",
);

const FIREARMS = words("pistols?|rifles?|revolvers?|tabanca|tabancası|tüfek|tüfeği");
const HARMLESS_GUN = words(
  "toys?|water|nerf|foam|spray|paint|glue|massage|soap|bubble|lego|holder|oyuncak|su|boya|silikon|masaj|köpük|sabun|yapıştırıcı|nerf|hava|yıkama|püskürtme|mum|zımba|ısı|kaynak|yakıt|lazer",
);

export function isRestrictedProduct(title: string): boolean {
  const t = fold(title);
  if (ALWAYS.test(t)) return true;
  if (FIREARMS.test(t) && !HARMLESS_GUN.test(t)) return true;
  if (DRINK_ACCESSORY.test(t)) return false;
  return SPIRITS.test(t) || (WINE_OR_BEER.test(t) && VOLUME.test(t));
}
