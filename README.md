# Отпечаток LLM (Dubias Checker)

Веб-интерфейс для определения языковой модели по числовому отпечатку на базе [Ikaleio/dubias](https://github.com/Ikaleio/dubias) (MIT).

При каждом открытии приложение проверяет последний коммит `Ikaleio/dubias` на GitHub и свежую базу моделей на `lm.ikale.io` (с кэшированием в `IndexedDB` и резервным встроенным движком).

## Публикация на Vercel

Проект полностью готов к деплою — в папке уже есть `vercel.json` (`buildCommand: "npm run build:web"`, `outputDirectory: "dist"`).

### Способ 1: через GitHub
1. Загрузите папку `dubias-ui` в репозиторий GitHub (если она лежит внутри общего репозитория, укажите **Root Directory**: `dubias-ui`).
2. Откройте [vercel.com/new](https://vercel.com/new), выберите репозиторий и нажмите **Deploy**.
3. Дополнительные переменные окружения и настройки фреймворка не требуются.

### Способ 2: через Vercel CLI
```bash
cd dubias-ui
npx vercel --prod
```

## Локальная сборка

```bash
npm install
npm run build:web   # лёгкая веб-версия в dist/ (~640 КБ) — используется на Vercel
npm run build       # локальная сборка (включая standalone HTML при наличии /tmp/dubias-data)
```

## Безопасность и производительность на Vercel
- В `dist/index.html` не вшивается 7.3 МБ детектора — страница весит ~643 КБ (~178 КБ в gzip), открывается мгновенно, а база моделей загружается один раз с `lm.ikale.io` и кэшируется в `IndexedDB`.
- `vercel.json` задаёт `Content-Security-Policy` с `'wasm-unsafe-eval'` и `blob:`, поэтому на Vercel работают и прямая загрузка актуального кода с GitHub, и быстрый WASM-реранкер.
