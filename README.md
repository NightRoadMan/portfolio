# Портфолио Артёма Ли

Сайт-портфолио продуктового дизайнера: https://nightroadman.github.io/portfolio/

Статический сайт без сборки страниц. Деплой — GitHub Pages из ветки `main` (файл `.nojekyll`, без workflows), обновляется примерно через минуту после мержа.

## Локальный запуск

Мозг грузится как ES-модуль и тянет данные через fetch, поэтому двойной клик по `index.html` не сработает — нужен локальный сервер:

```bash
cd ~/Portfolio
python3 -m http.server 8000
# открыть http://localhost:8000
```

## Что где лежит

| Путь | Что это |
|---|---|
| `index.html` | Главная: шапка, первый экран, список проектов, контакты. Стили и скрипты внутри файла. |
| `doctors-showcases/` | Кейс НаПоправку «Витрина врачей и заболеваний», картинки в `img/` |
| `napopravku-home/` | Кейс НаПоправку «Новый главный экран» |
| `napopravku-loyalty/` | Кейс НаПоправку «Механики скидок на записи: Горящая цена и запись за баллы» |
| `cso/` | Кейс Syngenta · EPAM «Chemical Search and Ordering» |
| `napopravku-showcases/` | Не кейс: переадресация старой ссылки на `doctors-showcases/` |
| `covers/` | Слои анимированных обложек (`showcases/`, `home/`, `loyalty/`) |
| `brain/` | 3D-мозг из МРТ на первом экране (см. ниже) |
| `media/` | Анимированная звезда у заголовка (`star.mp4`, постер, маска) |
| `fonts/` | Шрифты, подключены через `@font-face` |
| `logos/` | Логотипы компаний и инструментов; если файла нет, показывается квадрат с первой буквой |
| `icons/`, `favicon.ico`, `site.webmanifest` | Иконки сайта |
| `og-image.jpg` | Превью ссылки для соцсетей |
| `avatar.jpg`, `Artem_Li_Lead_Product_Designer_CV.pdf` | Аватар в шапке и резюме (пункт меню «резюме» открывает его в новой вкладке). Исходник резюме и правила ATS лежат в файлах проекта, папка cv |

## Проекты на главной

Карточки собираются из массива `projects` в скрипте внизу `index.html`. Поле `case` — путь к странице кейса; без него карточка показывается без ссылки. Поле `cover` включает особую обложку (`showcases`, `loyalty`).

## Мозг

- Исходники: `brain/brain-hero.src.js` (сцена на three.js), `brain/brain-worker.src.js` (Web Worker, строит облако точек и оболочку вне главного потока), `brain/brain-core.js` (общая логика без DOM).
- Собранные файлы, которые грузит страница: `brain/brain-hero.js` и `brain/brain-worker.js`.
- Сборка (esbuild 0.28, three@0.170.0):

  ```bash
  npm i three@0.170.0 esbuild
  esbuild brain/brain-hero.src.js --bundle --format=esm --minify --charset=utf8 --outfile=brain/brain-hero.js
  esbuild brain/brain-worker.src.js --bundle --format=iife --minify --charset=utf8 --outfile=brain/brain-worker.js
  ```

  После сборки подними `?v=` у импорта `brain-hero.js` в `index.html`, а при пересборке воркера ещё и `WORKER_URL` в `brain-hero.src.js`.
- Данные в `brain/data/`: объём 1.0 мм (156×177×151) из реальной серии МРТ, маска HD-BET. Пересборка: `brain/tools/build_atlas.py` (команды в его шапке). Сами DICOM в репозиторий не кладём.
- Число точек: десктоп 400k, телефон 180k (задаётся в `index.html`).
- Скролл по проектам ведёт срез МРТ сверху вниз: страница шлёт событие `brain:slice`, модуль переводит его в `hero.setSlice()`. На десктопе мозг уменьшается и уезжает в колонку рядом с проектами через CSS-переменные `--bs` и `--bx`.
- Тесты мозга хранятся вне репозитория.

## Шрифты

- Medeo Sans и Mono (SIL Open Font License, `fonts/OFL.txt`) — основной текст.
- Unbounded — заголовки, Caveat — рукописные подписи. Оба в подмножествах cyrillic и latin.
