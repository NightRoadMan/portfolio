// Ссылка «Следующий кейс» внизу каждого кейса.
// Порядок — как на главной (массив projects в index.html). После последнего кейса ссылка ведёт на первый.
// Новый кейс: добавить строку сюда (title — по-русски, en — по-английски) и подключить на его странице
// <script src="../cases.js" defer></script> (в английской копии en/<кейс>/ — src="../../cases.js").
// (стили .next есть в CSS каждой страницы кейса).
(() => {
  const cases = [
    { path: "doctors-showcases/", title: "Витрина врачей и\u00a0заболеваний: сначала врач, потом оплата", en: "Doctor and condition directories: choose a doctor, then pay" },
    { path: "napopravku-home/", title: "Новый главный экран: все сервисы на\u00a0одном экране", en: "Every service on the new home screen" },
    { path: "napopravku-loyalty/", title: "Механики скидок на\u00a0записи: Горящая\u00a0цена и\u00a0запись за\u00a0баллы", en: "Appointment discounts with Hot\u00a0Price and Pay with points" },
    { path: "cso/", title: "Chemical Search and Ordering: одна точка входа для заказа реактивов в\u00a0трёх лабораториях", en: "Chemical Search and Ordering gives three labs one place to order reagents" },
    { path: "synui/", title: "SynUI: от компонентов к команде", en: "SynUI: from components to team" },
  ];
  const here = location.pathname.replace(/index\.html$/, "");
  const en = /\/en\/[^/]+\/$/.test(here);  // English copy of a case: en/<case>/
  const i = cases.findIndex((c) => here.endsWith("/" + c.path));
  const main = document.querySelector("main");
  if (i < 0 || !main || main.querySelector(".next")) return;
  const next = cases[(i + 1) % cases.length];
  const a = document.createElement("a");
  a.className = "next col";
  a.href = "../" + next.path;
  a.innerHTML = en ? "<small>Next case</small><span></span>" : "<small>Следующий кейс</small><span></span>";
  a.querySelector("span").textContent = en ? next.en : next.title;
  main.append(a);
})();
