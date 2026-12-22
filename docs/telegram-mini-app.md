# Telegram Mini App

Sayt Telegram bot ichida Mini App sifatida ochiladi (BotFather «Menu Button» → `https://oliyfizika.uz/`).

## Qanday ishlaydi
- `assets/js/shell/app-shell.js` URL’da `#tgWebAppData=…` (yoki sessiyada `oliyfizika:tg`) bo‘lsa
  `assets/js/telegram/mini-app.js` ni yuklaydi. Oddiy brauzerda hech narsa yuklanmaydi.
- `mini-app.js`: `telegram-web-app.js` SDK, `ready()/expand()`, Telegram sarlavha/fon ranglari `--of-*`
  tokenlaridan, foydalanuvchi tema tanlamagan bo‘lsa Telegram’ning yorug‘/qorong‘i rejimi
  (`sessionStorage["oliyfizika:tgScheme"]`, `prefs.js` va `theme-boot.js` o‘qiydi), «Orqaga» tugmasi,
  tashqi havolalar `openLink`/`openTelegramLink` orqali.
  Google tugmasi Telegram ichida brauzerda ulash yo‘riqnomasini ochadi.
- Kirish: `functions/index.js` → `telegramAuth` (europe-west1, HTTPS). initData bot tokeni bilan
  tekshiriladi (`functions/telegram-init-data.js`, testlar: `cd functions && npm test`), so‘ng
  Firebase custom token qaytadi.
  - `login` — `telegramLinks/{telegramId}` bo‘lsa, o‘sha uid ga kiradi; bo‘lmasa foydalanuvchiga tanlov:
    «Telegram orqali davom etish» (`create`, uid = `tg_<id>`), «Google hisobim bor» yoki «Email bilan kirish».
  - `link` — email bilan kirgan foydalanuvchi Mini App’da bo‘lsa, Telegram shu hisobga jim bog‘lanadi
    (`users/{uid}.telegramId`). Progress va `mockTestsAccess`/`attestationAccess` o‘sha uid da qoladi.
    `tg_` hisobdan email hisobga qayta bog‘lash mumkin; boshqa email hisobga bog‘langan bo‘lsa — 409.
  - `link-code` — Google (yoki email) hisobni brauzerdan ulash, initData kerak emas, faqat Firebase ID token:
    1. Sayt → Sozlamalar → Telegram → «Telegram’ni ulash» bir martalik `t.me/<bot>?start=link_<kod>` havolasini oladi
       (10 daqiqa; `telegramLinkCodes/{uid}` da faqat SHA-256 saqlanadi, hisobga bitta faol kod).
    2. Bot hisob nomi va niqoblangan emailni ko‘rsatib, tasdiq so‘raydi (`functions/telegram-link.js`).
    3. Tasdiqlangach `telegramLinks/{telegramId}` shu uid ga o‘tadi. Oldin `tg_` hisob bo‘lsa, undagi faol ruxsatlar
       ko‘chadi (uzunroq muddat qoladi), test natijalari ko‘chmaydi. Kutilayotgan chek ham yangi hisobga tasdiqlanadi.
    4. Mini App `tg_` sessiyada ochilsa, `login` bilan bir marta tekshirib, ulangan hisobga o‘zi o‘tadi.
- `telegramLinks` va `telegramLinkCodes` kolleksiyalari clientga yopiq (`firestore.rules`).

## Sozlash (bir marta, egasi bajaradi)
1. Firebase loyihasi **Blaze** tarifida bo‘lishi kerak (Cloud Functions uchun).
2. Bot tokenini sirli saqlash (token hech qachon gitga yoki chatga yozilmaydi):
   `firebase functions:secrets:set TELEGRAM_BOT_TOKEN --project oliy-fizika`
3. Deploy (main’ning yangi nusxasidan):
   ```
   cd /tmp && rm -rf ofz && git clone --depth 1 https://github.com/oliyfizika/oliyfizika.uz.git ofz && cd ofz
   (cd functions && npm install)
   firebase deploy --only functions,firestore:rules --project oliy-fizika
   ```
4. Custom token imzolash huquqi (bir marta):
   ```
   gcloud services enable iamcredentials.googleapis.com --project oliy-fizika
   gcloud iam service-accounts add-iam-policy-binding 988726708702-compute@developer.gserviceaccount.com \
     --member=serviceAccount:988726708702-compute@developer.gserviceaccount.com \
     --role=roles/iam.serviceAccountTokenCreator --project oliy-fizika
   ```
   (yoki Google Cloud Console → IAM → shu service account’ga «Service Account Token Creator» roli).
5. BotFather: `/mybots` → bot → Bot Settings → Menu Button → URL `https://oliyfizika.uz/`.
   Ixtiyoriy: Bot Settings → Configure Mini App (profilda «Open» tugmasi) va `/newapp` (t.me/<bot>/<app> havolasi).

Tekshirish: `curl -X POST https://europe-west1-oliy-fizika.cloudfunctions.net/telegramAuth -H 'Content-Type: application/json' -d '{"initData":"x"}'` → `401 {"error":"bad-hash"}`.

---

# To‘lov va muddatli ruxsat (bot orqali chek)

**Oqim.** Mini App → «Ruxsat olish» oynasi (`assets/js/payments/access-offer.js`, mahsulotlar `paymentProducts`) →
bot (`/start pay_<mahsulotId>`) rekvizitni yuboradi → foydalanuvchi chek rasmini yuboradi →
`paymentRequests/{id}` (pending) yaratiladi va **owner**ga chek rasmi «✅ Ruxsat berish / ❌ Rad etish» tugmalari bilan boradi →
owner tasdiqlasa, `users/{uid}` da `mockTestsAccess` (yoki `attestationAccess`) `true` bo‘ladi va `<bayroq>Until` (muddat) yoziladi.

**Muddat.** Sayt va Rules’dagi hamma tekshiruvlar oddiy bool bayroqqa tayanadi, shuning uchun ular o‘zgarmadi.
`expireAccess` (har kuni 03:00, Toshkent) muddati o‘tganlarda bayroqni `false` qiladi va `<bayroq>Until` ni o‘chiradi.
`<bayroq>Until` yo‘q bo‘lsa — ruxsat muddatsiz (admin panelda qo‘lda berilgan ruxsatlar shunday). Admin panelda
bayroq qo‘lda o‘zgartirilsa, muddat ham bekor bo‘ladi. Mavjud faol muddat tasdiqlashda **uzaytiriladi**.

**Xavfsizlik.** Webhook faqat `X-Telegram-Bot-Api-Secret-Token` mos kelsa ishlaydi. Tugmani faqat `adminRole == "owner"`
bo‘lgan va Telegram’i hisobiga bog‘langan foydalanuvchi bosa oladi. `paymentRequests`, `telegramSessions`, `telegramLinks`
clientga yopiq; mahsulotlar/rekvizitlarni faqat `kirish-huquqlari` bo‘limi admini (owner) yozadi. Cheklar Telegram’da qoladi.

## Sozlash (owner)
1. Sirlar (token chatga yozilmaydi):
   ```
   firebase functions:secrets:set TELEGRAM_PAY_BOT_TOKEN --project oliy-fizika      # to‘lov botining tokeni
   openssl rand -hex 24 | firebase functions:secrets:set TELEGRAM_WEBHOOK_SECRET --data-file - --project oliy-fizika
   ```
2. Avval **rules**, so‘ng funksiyalar (yangi nusxadan): `firebase deploy --only firestore:rules,functions --project oliy-fizika`
3. Webhook (bir marta): `./functions/scripts/set-webhook.sh`.
   **Diqqat:** webhook o‘rnatilgach, shu bot boshqa joyda (kompyuterdagi polling) ishlay olmaydi — eski funksiyali botga ulamang.
4. Owner Mini App’ni **email bilan kirgan holda** bir marta ochadi (Telegram owner hisobiga bog‘lanadi; bot shu orqali tanib, chekni yuboradi).
5. Admin → **To‘lovlar**: rekvizit (karta) va mahsulotlarni kiriting. Mahsulot: nom, narx, muddat (kun, 0 — muddatsiz), qaysi ruxsatni beradi.

## Bot ma’lumotlari
Tavsif («What can this bot do?»), profildagi qisqa ma’lumot va buyruqlar menyusi: `./functions/scripts/set-bot-info.sh`.
`/start` xabaridagi «Milliy sertifikat testlari» tugmasi va `/milliy` buyrug‘i `milliy-sertifikat/milliy-sertifikat.html` ni ilovada ochadi (`functions/telegram-bot.js`, `MS_URL`).
Matnlar shu faylda tahrirlanadi, so‘ng skript qayta ishga tushiriladi. Rasm faqat BotFather’da (`/setuserpic`) almashadi.

## Doimiy menyu va avtomatik xabarlar
Pastdagi tugmalar: **Testlar** (ochiq va kelgusi sessiyalar), **Natijalarim** (oxirgi 5 ta natija), **Ruxsat olish**, **Yordam** (eslatmani yoqish/o‘chirish).
Menyu `/start` yoki istalgan matn yozilganda chiqadi.

| Xabar | Qachon | Kimga |
|---|---|---|
| Test ochildi | sessiya `opensAt` vaqtida (5 daqiqagacha kechikadi) | `mockTestsAccess` bor + owner |
| Yopilishiga oz qoldi | `closesAt` dan 1 soat oldin (sessiya ≥ 3 soat bo‘lsa) | shulardan hali boshlamaganlar |
| Natija | admin yakunlagach, 5 daqiqa ichida, bir marta | ishtirokchining o‘ziga |
| Ruxsat tugayapti | har kuni 10:00, 3 kun qolganda | muddatli ruxsati borlar |

**E’lon (faqat owner).** `/elon` yoki `/start` dagi «📣 E’lon yuborish» → bitta xabar (matn, rasm, video, fayl) → ko‘rib chiqish → kimga → tasdiqlash.
5 daqiqa ichida tarqatiladi, «To‘xtatish» bilan uziladi, oxirida hisobot keladi (`functions/bot-broadcast.js`, `botBroadcasts`, `botAdmin`).
Oluvchilar: hisobini ulagan yoki botni ishga tushirgan hamma, eslatmani o‘chirgan va botni bloklaganlardan tashqari.

Faqat Telegram’i hisobiga ulangan va botni ishga tushirgan odamlarga boradi. 23:00–07:00 da ovozsiz.
Funksiyalar: `notifySessions` (har 5 daqiqa), `remindExpiry` (har kuni) — `functions/bot-notify.js`. Takrorlanmaslik: `botJobs`, `botNotifications`; sozlama: `botPrefs` (hammasi clientga yopiq).
Sinov: `cd functions && npm test`.
