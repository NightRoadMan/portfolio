// Ссылки «Предыдущий кейс» и «Следующий кейс» внизу каждого кейса.
// Список кейсов берётся с главной (массив projects в ../index.html; для en/<кейс>/ это en/index.html):
// те же порядок и названия, что у карточек. Скрытые (hidden: true) и проекты без своей страницы (без case: "…") пропускаются.
// Поэтому добавить, скрыть или переставить кейс достаточно на главной: ссылки в кейсах пересчитаются сами.
// Список закольцован: у первого кейса предыдущий — последний, у последнего следующий — первый.
// На странице кейса нужны <link rel="stylesheet" href="../cases.css"> и <script src="../cases.js" defer></script>
// (в английской копии en/<кейс>/ — ../../cases.css и ../../cases.js).
(() => {
  const main = document.querySelector("main");
  if (!main || main.querySelector(".case-nav")) return;
  const here = location.pathname.replace(/index\.html$/, "");
  const en = /\/en\/[^/]+\/$/.test(here);  // английская копия кейса: en/<кейс>/
  // значение строкового поля из строки массива projects, с \u00a0 и прочими экранированиями
  const str = (line, key) => {
    const m = line.match(new RegExp("\\b" + key + ': "((?:[^"\\\\]|\\\\.)*)"'));
    return m ? JSON.parse('"' + m[1] + '"') : "";
  };

  fetch("../index.html").then((r) => (r.ok ? r.text() : Promise.reject(r.status))).then((html) => {
    const from = html.indexOf("const projects = [");
    if (from < 0) return;
    const list = html.slice(from, html.indexOf("\n  ]", from));
    const cases = [];
    for (const line of list.split("\n")) {
      if (!/^\s*\{ id: "/.test(line) || /\bhidden: true\b/.test(line)) continue;
      const path = str(line, "case"), title = str(line, "title");
      if (path && title && !/^([a-z]+:|\/)/i.test(path)) cases.push({ path, title });
    }
    const i = cases.findIndex((c) => here.endsWith("/" + c.path));
    if (i < 0 || cases.length < 2) return;
    const prev = cases[(i - 1 + cases.length) % cases.length];
    const next = cases[(i + 1) % cases.length];

    const link = (c, cls, label) => {
      const a = document.createElement("a");
      a.className = "case-link " + cls;
      a.href = "../" + c.path;
      a.innerHTML = "<small></small><span></span>";
      a.querySelector("small").textContent = label;
      a.querySelector("span").textContent = c.title;
      return a;
    };
    const nav = document.createElement("nav");
    nav.className = "case-nav col";
    nav.setAttribute("aria-label", en ? "Other cases" : "Другие кейсы");
    if (prev !== next) nav.append(link(prev, "is-prev", en ? "Previous case" : "Предыдущий кейс"));
    nav.append(link(next, "is-next", en ? "Next case" : "Следующий кейс"));
    main.append(nav);
  }).catch(() => {});
})();
