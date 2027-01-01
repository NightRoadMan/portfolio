// Общее содержание кейсов. На странице нужны <nav class="toc" id="toc"> со ссылками на разделы, id="intro" у шапки и toc.css.
// Широкие иллюстрации, под которыми шкала должна прятаться, помечаются data-toc-hide; ленты data-rail учитываются сами.
// Оглавление-хронология. Шкала начинается пунктом «Начало» (верх страницы) и заканчивается последним разделом, за ним засечек нет.
// Между соседними пунктами равные отрезки; внутри отрезка ручка идёт пропорционально скроллу, поэтому подписи не наезжают друг на друга.
(() => {
  const toc = document.getElementById("toc");
  if (!toc) return;
  const items = [...toc.querySelectorAll("li")];
  const secs = items.map((li) => document.querySelector(li.querySelector("a").getAttribute("href")));
  const handle = toc.querySelector(".toc-handle");
  const n = items.length, segs = n - 1, MINOR = 3;
  // засечки: мажорная на начале каждого раздела, между ними по три мелкие
  const frag = document.createDocumentFragment();
  for (let k = 0; k <= segs * (MINOR + 1); k++) {
    if (k % (MINOR + 1) === 0) continue;
    const t = document.createElement("i"); t.className = "toc-tick"; t.style.top = (k / (segs * (MINOR + 1)) * 100) + "%"; frag.append(t);
  }
  toc.prepend(frag);
  items.forEach((li, i) => { li.style.top = (i / segs * 100) + "%"; });
  let ys = [], max = 1, h = 1, active = -1;
  const measure = () => {
    max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    const line = innerHeight * 0.35;  // раздел становится текущим, когда его заголовок поднялся до трети экрана
    ys = [0];
    secs.slice(1).forEach((s) => ys.push(Math.max(ys[ys.length - 1] + 1, Math.min(max, s.getBoundingClientRect().top + scrollY - line))));
    h = toc.clientHeight;
    update();
  };
  const toT = (y) => {
    if (y >= ys[segs]) return 1;
    for (let k = 0; k < segs; k++) if (y < ys[k + 1]) return (k + Math.max(0, (y - ys[k]) / (ys[k + 1] - ys[k]))) / segs;
  };
  const toY = (t) => { const x = Math.min(1, Math.max(0, t)) * segs, k = Math.min(segs - 1, Math.floor(x)); return ys[k] + (x - k) * (ys[k + 1] - ys[k]); };
  const update = () => {
    const y = scrollY;
    handle.style.transform = `translateY(${(toT(y) * h).toFixed(1)}px)`;
    let a = 0; for (let i = 0; i < n; i++) if (y >= ys[i] - 1) a = i;
    if (a !== active) {
      items.forEach((li, i) => { li.classList.toggle("is-active", i === a); li.querySelector("a").toggleAttribute("aria-current", i === a); });
      if (a >= 0) items[a].querySelector("a").setAttribute("aria-current", "location");
      active = a;
    }
  };
  // перетаскивание: шкала — это полоса прокрутки страницы; клик без движения по подписи — обычный переход по якорю
  let drag = null;
  const yAt = (e) => { const r = toc.getBoundingClientRect(); return (e.clientY - r.top) / r.height; };
  toc.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, y0: e.clientY, moved: false, link: e.target.closest("a") };
    if (!drag.link) { e.preventDefault(); toc.setPointerCapture(e.pointerId); toc.classList.add("is-dragging"); scrollTo({ top: toY(yAt(e)), behavior: "instant" }); drag.moved = true; }
  });
  toc.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved) { if (Math.abs(e.clientY - drag.y0) < 4) return; drag.moved = true; toc.setPointerCapture(e.pointerId); toc.classList.add("is-dragging"); }
    scrollTo({ top: toY(yAt(e)), behavior: "instant" });
  });
  const end = () => { if (drag && drag.moved) { toc.classList.remove("is-dragging"); toc.addEventListener("click", (ev) => ev.preventDefault(), { once: true, capture: true }); setTimeout(() => { drag = null; }, 0); } else drag = null; };
  toc.addEventListener("pointerup", end); toc.addEventListener("pointercancel", end);
  // наведение мышью (десктоп): засечки в радиусе четырёх шагов от курсора вытягиваются, как у шкалы мозга на главной
  const steps = segs * (MINOR + 1);
  const dockEls = [...toc.querySelectorAll(".toc-tick")].map((t) => [t, parseFloat(t.style.top) / 100 * steps, 12])
    .concat(items.map((li, i) => [li, i * (MINOR + 1), 18]));
  const dockOn = window.matchMedia("(hover: hover) and (pointer: fine) and (min-width: 768px)");
  const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
  toc.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || !dockOn.matches || drag) return;
    const hi = yAt(e) * steps;
    toc.classList.add("is-dock");
    dockEls.forEach(([el, k, base]) => el.style.setProperty("--tw", (base + 30 * smooth(1 - Math.abs(k - hi) / 4)).toFixed(1) + "px"));
  });
  toc.addEventListener("pointerleave", () => { toc.classList.remove("is-dock"); dockEls.forEach(([el]) => el.style.removeProperty("--tw")); });
  addEventListener("scroll", update, { passive: true });
  addEventListener("resize", measure);
  addEventListener("load", measure);
  if ("ResizeObserver" in window) new ResizeObserver(measure).observe(document.body);
  measure();
  toc.classList.add("is-ready");
  // шкала прячется, пока в середине экрана лента или широкая иллюстрация, которая заходит под неё
  if (!("IntersectionObserver" in window)) return;
  const wide = new Set();
  const io = new IntersectionObserver((es) => {
    es.forEach((e) => { if (e.isIntersecting) wide.add(e.target); else wide.delete(e.target); });
    hide();
  }, { rootMargin: "-20% 0px -20% 0px" });
  const hide = () => { const left = toc.getBoundingClientRect().left; toc.classList.toggle("is-under-rail", [...wide].some((el) => el.getBoundingClientRect().right > left + 1)); };
  document.querySelectorAll("[data-rail], [data-toc-hide]").forEach((el) => io.observe(el));
  addEventListener("resize", hide);
})();
