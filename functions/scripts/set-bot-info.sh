#!/usr/bin/env bash
# Bot ma'lumotlarini yangilaydi: tavsif («What can this bot do?»), profildagi qisqa ma'lumot va buyruqlar menyusi.
# Bot nomi va rasmi o'zgarmaydi (rasm faqat BotFather'da: /setuserpic). Istalgan vaqtda qayta ishga tushirsa bo'ladi.
# Token ekranga chiqarilmaydi va fayllarga yozilmaydi.
set -euo pipefail
PROJECT="${PROJECT:-oliy-fizika}"

# Suhbat boshlanmasdan oldin ko'rinadi (512 belgigacha)
DESCRIPTION='⚛️ OliyFizika.uz — fizika bo‘yicha onlayn ta’lim

📝 Milliy sertifikat mock testlari
🎯 DTM variantlari
👨‍🏫 Attestatsiya testlari
📚 Umumiy fizika: darslar va testlar
🔬 Simulyatsiyalar va virtual laboratoriyalar

Hammasi Telegram ichida ochiladi. Saytdagi hisobingizni ulasangiz, natijalaringiz ham shu yerda bo‘ladi.

Boshlash uchun «Start» tugmasini bosing 👇
Savollar uchun: @oliyfizika_uz'

# Bot profilida va havola ulashilganda ko'rinadi (120 belgigacha)
SHORT='Fizika: milliy sertifikat, DTM va attestatsiya testlari, simulyatsiyalar. Sayt: oliyfizika.uz. Aloqa: @oliyfizika_uz'

COMMANDS='[{"command":"start","description":"Bosh menyu va ilovani ochish"},{"command":"milliy","description":"Milliy sertifikat testlari"},{"command":"dtm","description":"DTM variantlari"},{"command":"pay","description":"Ruxsat olish (to‘lov)"},{"command":"id","description":"Telegram ID raqamim"}]'

TOKEN="$(firebase functions:secrets:access TELEGRAM_PAY_BOT_TOKEN --project "$PROJECT")"
API="https://api.telegram.org/bot${TOKEN}"

echo "Oldingi matnlar (kerak bo'lsa, qaytarish uchun):"
curl -sS "$API/getMyDescription"; echo
curl -sS "$API/getMyShortDescription"; echo

# call <metod> <maydon> <qiymat>
call() {
  local out
  out="$(curl -sS "$API/$1" --data-urlencode "$2=$3")"
  case "$out" in
    *'"ok":true'*) echo "✅ $1" ;;
    *) echo "❌ $1: $out"; exit 1 ;;
  esac
}
call setMyDescription description "$DESCRIPTION"
call setMyShortDescription short_description "$SHORT"
call setMyCommands commands "$COMMANDS"
