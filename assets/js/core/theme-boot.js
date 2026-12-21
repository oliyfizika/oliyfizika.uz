/* OliyFizika.uz — tema, til va sidebar holatini sahifa chizilishidan OLDIN qo'llaydi (miltillashsiz).
   <head> ichida oddiy (module emas) skript sifatida ulanadi. */
(function () {
  var root = document.documentElement;
  function read(key, fallback) {
    try {
      var raw = localStorage.getItem("oliyfizika:" + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }
  var fallback = "light";
  try {
    var tg = sessionStorage.getItem("oliyfizika:tgScheme"); // Telegram Mini App rejimi
    if (tg === "dark" || tg === "light") fallback = tg;
  } catch (e) {}
  var pref = read("theme", fallback);
  var dark = pref === "dark" || (pref === "system" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-theme", dark ? "dark" : "light");
  var lang = read("lang", "uz");
  root.setAttribute("lang", lang === "ru" || lang === "en" ? lang : "uz");
  if (read("sidebarCollapsed", false) === true) root.setAttribute("data-sidebar", "collapsed");
  root.classList.add("of-shell");
})();
