# Telegram Mini App

Sayt Telegram bot ichida Mini App sifatida ochiladi (BotFather «Menu Button» → `https://oliyfizika.uz/`).

## Qanday ishlaydi
- `assets/js/shell/app-shell.js` URL’da `#tgWebAppData=…` (yoki sessiyada `oliyfizika:tg`) bo‘lsa
  `assets/js/telegram/mini-app.js` ni yuklaydi. Oddiy brauzerda hech narsa yuklanmaydi.
- `mini-app.js`: `telegram-web-app.js` SDK, `ready()/expand()`, Telegram sarlavha/fon ranglari `--of-*`
  tokenlaridan, foydalanuvchi tema tanlamagan bo‘lsa Telegram’ning yorug‘/qorong‘i rejimi
  (`sessionStorage["oliyfizika:tgScheme"]`, `prefs.js` va `theme-boot.js` o‘qiydi), «Orqaga» tugmasi,
  tashqi havolalar `openLink`/`openTelegramLink` orqali. Google tugmasi Telegram ichida yashirin.
- Kirish: `functions/index.js` → `telegramAuth` (europe-west1, HTTPS). initData bot tokeni bilan
  tekshiriladi (`functions/telegram-init-data.js`, testlar: `cd functions && npm test`), so‘ng
  Firebase custom token qaytadi.
  - `login` — `telegramLinks/{telegramId}` bo‘lsa, o‘sha uid ga kiradi; bo‘lmasa foydalanuvchiga tanlov:
    «Telegram orqali davom etish» (`create`, uid = `tg_<id>`) yoki «Email bilan kirish».
  - `link` — email bilan kirgan foydalanuvchi Mini App’da bo‘lsa, Telegram shu hisobga jim bog‘lanadi
    (`users/{uid}.telegramId`). Progress va `mockTestsAccess`/`attestationAccess` o‘sha uid da qoladi.
    `tg_` hisobdan email hisobga qayta bog‘lash mumkin; boshqa email hisobga bog‘langan bo‘lsa — 409.
- `telegramLinks` kolleksiyasi clientga yopiq (`firestore.rules`).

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
