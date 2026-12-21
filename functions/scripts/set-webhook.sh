#!/usr/bin/env bash
# To'lov botini Cloud Function'ga ulaydi (setWebhook). Bir marta ishga tushiriladi.
# DIQQAT: webhook o'rnatilgach, bu bot boshqa joyda (masalan kompyuterdagi getUpdates/polling) ishlay olmaydi.
# Token ekranga chiqarilmaydi va fayllarga yozilmaydi.
set -euo pipefail
PROJECT="${PROJECT:-oliy-fizika}"
URL="https://europe-west1-${PROJECT}.cloudfunctions.net/telegramWebhook"

TOKEN="$(firebase functions:secrets:access TELEGRAM_PAY_BOT_TOKEN --project "$PROJECT")"
SECRET="$(firebase functions:secrets:access TELEGRAM_WEBHOOK_SECRET --project "$PROJECT")"

curl -sS "https://api.telegram.org/bot${TOKEN}/setWebhook" \
  --data-urlencode "url=${URL}" \
  --data-urlencode "secret_token=${SECRET}" \
  --data-urlencode 'allowed_updates=["message","callback_query"]'
echo
curl -sS "https://api.telegram.org/bot${TOKEN}/getWebhookInfo" | sed -E 's/"url":"[^"]*"/"url":"<yashirildi>"/'
echo
