// Ссылка «Следующий кейс» внизу каждого кейса.
// Порядок — как на главной (массив projects в index.html). После последнего кейса ссылка ведёт на первый.
// Новый кейс: добавить строку сюда и подключить на его странице <script src="../cases.js" defer></script>
// (стили .next есть в CSS каждой страницы кейса).
(() => {
  const cases = [
    { path: "doctors-showcases/", title: "Витрина врачей и\u00a0заболеваний: сначала врач, потом оплата" },
    { path: "napopravku-home/", title: "Новый главный экран: все сервисы на\u00a0одном экране" },
    { path: "napopravku-loyalty/", title: "Механики скидок на\u00a0записи: Горящая\u00a0цена и\u00a0запись за\u00a0баллы" },
    { path: "cso/", title: "Chemical Search and Ordering: одна точка входа для заказа реактивов в\u00a0трёх лабораториях" },
  ];
  const here = location.pathname.replace(/index\.html$/, "");
  const i = cases.findIndex((c) => here.endsWith("/" + c.path));
  const main = document.querySelector("main");
  if (i < 0 || !main || main.querySelector(".next")) return;
  const next = cases[(i + 1) % cases.length];
  const a = document.createElement("a");
  a.className = "next col";
  a.href = "../" + next.path;
  a.innerHTML = "<small>Следующий кейс</small><span></span>";
  a.querySelector("span").textContent = next.title;
  main.append(a);
})();
