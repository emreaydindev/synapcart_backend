import type { Context } from "hono";

/**
 * Error and status messages are written in Turkish where they are thrown; this is their English
 * text. test/i18n.test.ts fails when a message in src/ has no translation here.
 */
const ENGLISH: Record<string, string> = {
  "Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.": "Something went wrong. Please try again.",
  "Geçersiz istek.": "Invalid request.",
  "Oturumunuzun süresi doldu. Lütfen tekrar giriş yapın.": "Your session has expired. Please log in again.",
  "Çok fazla istek gönderdiniz. Lütfen biraz bekleyip tekrar deneyin.": "Too many requests. Please wait a little and try again.",

  // Plan and permissions
  "Bu özellik Premium üyelere özeldir.": "This feature is for Premium members.",
  "Bu eski sohbet ücretsiz planda kilitli. Tüm geçmişine erişmek için Premium'a geç.":
    "This older chat is locked on the free plan. Go Premium to open your full history.",
  "Asistanı kullanmak için önce verilerinin yapay zekâ hizmetiyle paylaşılmasına izin vermelisin.":
    "To use the assistant, first allow your data to be shared with the AI service.",
  "Asistanı kullanmak için önce e-posta adresini doğrula.": "To use the assistant, verify your email address first.",

  // Account
  "Hatalı email veya şifre.": "Wrong email or password.",
  "Bu email zaten kayıtlı.": "This email is already registered.",
  "Mevcut şifre hatalı.": "The current password is wrong.",
  "Şifre hatalı.": "Wrong password.",
  "Şifre çok uzun.": "The password is too long.",
  "Şifre hem harf hem rakam içermelidir.": "The password must contain both letters and digits.",
  "İsim boş olamaz.": "The name can't be empty.",
  "Desteklenmeyen dil.": "Unsupported language.",
  "Desteklenmeyen para birimi.": "Unsupported currency.",

  // Email links
  "Bu email adresiyle ilişkili bir hesap varsa, şifre sıfırlama linki göndereceğiz.":
    "If there is an account with this email address, we'll send it a password reset link.",
  "Bu email adresiyle ilişkili bir hesap varsa, hesap silme onay linki göndereceğiz.":
    "If there is an account with this email address, we'll send it a deletion confirmation link.",
  "Geçersiz şifre sıfırlama linki.": "This password reset link is invalid.",
  "Şifre sıfırlama linkinin süresi dolmuş.": "This password reset link has expired.",
  "Şifreniz başarıyla sıfırlandı.": "Your password has been reset.",
  "Geçersiz hesap silme linki.": "This account deletion link is invalid.",
  "Hesap silme linkinin süresi dolmuş.": "This account deletion link has expired.",
  "Hesabınız ve tüm verileriniz silindi.": "Your account and all your data have been deleted.",
  "Geçersiz e-posta doğrulama linki.": "This verification link is invalid.",
  "E-posta doğrulama linkinin süresi dolmuş.": "This verification link has expired.",
  "E-posta adresin doğrulandı.": "Your email address is verified.",
  "Doğrulama e-postası şu an gönderilemedi. Lütfen birazdan tekrar dene.":
    "The verification email couldn't be sent right now. Please try again shortly.",

  // Chat, favorites and purchases
  "Mesaj boş olamaz.": "The message can't be empty.",
  "Oturum bulunamadı.": "Chat not found.",
  "Geçersiz ürün linki.": "Invalid product link.",
  "Favori ürün bulunamadı.": "Favorite not found.",
  "Bu abonelik başka bir hesaba ait.": "This subscription belongs to another account.",
  "Bilinmeyen abonelik ürünü.": "Unknown subscription product.",
  "Ödeme doğrulama şu an kullanılamıyor.": "Purchase verification isn't available right now.",
  "Satın alma doğrulanamadı.": "The purchase couldn't be verified.",
  "Satın alma şu an doğrulanamadı, lütfen tekrar deneyin.": "The purchase couldn't be verified right now. Please try again.",
};

/** Messages with a value in them. */
const ENGLISH_PATTERNS: [RegExp, string][] = [
  [/^Geçersiz alan: (.+)$/, "Invalid field: $1"],
  [/^Şifre en az (\d+) karakter olmalıdır\.$/, "The password must be at least $1 characters."],
  [
    /^Bugünkü (\d+) mesaj hakkını kullandın\..*$/,
    "You've used today's $1 messages. Go Premium to send more, or try again tomorrow.",
  ],
  [/^En fazla (\d+) fiyat alarmı kurabilirsin\..*$/, "You can have up to $1 price alerts. Remove one to add another."],
];

/** Turkish unless the request asks for another language first; the apps and the website send theirs. */
export function requestLanguage(c: Context): "tr" | "en" {
  const first = (c.req.header("accept-language") ?? "").split(",")[0].trim().toLowerCase();
  return !first || first === "*" || first.startsWith("tr") ? "tr" : "en";
}

export function translate(message: string, language: "tr" | "en"): string {
  if (language === "tr") return message;
  if (ENGLISH[message]) return ENGLISH[message];
  for (const [pattern, english] of ENGLISH_PATTERNS) {
    if (pattern.test(message)) return message.replace(pattern, english);
  }
  return message;
}
