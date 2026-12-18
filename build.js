import { build } from 'esbuild'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(ROOT, 'dist')
const SNAPSHOT_PATH = path.join(ROOT, 'src/dubias/snapshot.json')

const args = new Set(process.argv.slice(2))
const isWebOnly = args.has('--web') || process.env.VERCEL === '1' || process.env.CI_WEB === '1'

const DATA_DIR = '/tmp/dubias-data'
const BUNDLE_JSON_PATH = path.join(DATA_DIR, 'bundle.json')
const DETECTOR_ZST_PATH = path.join(DATA_DIR, 'shared_detector.bin.zst')
const STANDALONE_DIR = '/home/user'

function readRepoBuildInfo() {
  try {
    const raw = execSync('git -C /tmp/dubias-repo log -1 --format="%H%n%cI%n%s"', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    const [sha = '', date = '', msg = ''] = raw.split('\n')
    if (sha) {
      fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify({ sha, date, msg }, null, 2) + '\n', 'utf8')
      return { sha, date, msg }
    }
  } catch {
    // Expected on Vercel / fresh Git clones where /tmp/dubias-repo is absent
  }
  try {
    return JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'))
  } catch {
    return { sha: '', date: '', msg: '' }
  }
}

const buildInfo = readRepoBuildInfo()

fs.rmSync(DIST, { recursive: true, force: true })
fs.mkdirSync(DIST, { recursive: true })

const res = await build({
  entryPoints: [path.join(ROOT, 'src/app.ts')],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: ['es2022'],
  platform: 'browser',
  define: {
    __DUBIAS_BUILD_SHA__: JSON.stringify(buildInfo.sha || ''),
    __DUBIAS_BUILD_DATE__: JSON.stringify(buildInfo.date || ''),
    __DUBIAS_BUILD_MSG__: JSON.stringify(buildInfo.msg || ''),
  },
  metafile: false,
})
if (res.errors.length || !res.outputFiles?.length) {
  console.error(res.errors)
  process.exit(1)
}

const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const css = fs.readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8').replace(/<\/style/gi, '<\\/style')

// Exact 1:1 copy of sidebar .brand-icon (28x28, rx=8) centering ICO.fp(17)
const rawFaviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect width="28" height="28" rx="8" fill="#13161d"/><svg x="5.5" y="5.5" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#faf9f6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/></svg></svg>`
const faviconDataUri = `data:image/svg+xml,${encodeURIComponent(rawFaviconSvg)}`

function buildHtml({ embeddedBundle, embeddedZstB64, includeStaticIcon = false }) {
  const dataTags = embeddedBundle && embeddedZstB64
    ? `  <script type="application/json" id="embedded-bundle">${embeddedBundle.replace(/<\/script/gi, '<\\/script')}</script>\n  <script type="text/plain" id="embedded-detector-zst">${embeddedZstB64}</script>\n`
    : ''
  const iconHref = includeStaticIcon ? '/favicon.svg' : faviconDataUri
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Отпечаток LLM</title>
  <meta name="description" content="Определение языковой модели по числовому отпечатку на базе Ikaleio/dubias." />
  <meta name="theme-color" content="#faf9f6" media="(prefers-color-scheme: light)" />
  <meta name="theme-color" content="#0f1116" media="(prefers-color-scheme: dark)" />
  <link rel="icon" type="image/svg+xml" href="${iconHref}" />
  <style>${css}</style>
</head>
<body>
  <div id="app" class="app-shell"></div>
  <div id="modal-root"></div>
  <div id="toast-wrap" class="toast-wrap" aria-live="polite"></div>
${dataTags}  <script>${js}</script>
</body>
</html>
`
}

fs.writeFileSync(path.join(DIST, 'favicon.svg'), rawFaviconSvg, 'utf8')
fs.writeFileSync(path.join(DIST, 'robots.txt'), 'User-agent: *\nAllow: /\n', 'utf8')

if (isWebOnly) {
  const webHtml = buildHtml({ includeStaticIcon: true })
  fs.writeFileSync(path.join(DIST, 'index.html'), webHtml, 'utf8')
  console.log(`Built web bundle ${path.join(DIST, 'index.html')} (${(webHtml.length / 1024).toFixed(1)} KB)`)
  process.exit(0)
}

// Local standalone builds (keep inline data-URI favicon so file:// works with zero external files)
const liteHtml = buildHtml({})
fs.writeFileSync(path.join(DIST, 'index-lite.html'), liteHtml, 'utf8')
if (fs.existsSync(STANDALONE_DIR) && !args.has('--no-root')) {
  const liteOut = path.join(STANDALONE_DIR, 'dubias-checker-lite.html')
  fs.writeFileSync(liteOut, liteHtml, 'utf8')
  console.log(`Built ${liteOut} (${(liteHtml.length / 1024).toFixed(1)} KB)`)
}

if (fs.existsSync(BUNDLE_JSON_PATH) && fs.existsSync(DETECTOR_ZST_PATH)) {
  const embeddedBundle = fs.readFileSync(BUNDLE_JSON_PATH, 'utf8').trim()
  const embeddedZstB64 = fs.readFileSync(DETECTOR_ZST_PATH).toString('base64')
  const fullHtml = buildHtml({ embeddedBundle, embeddedZstB64 })
  fs.writeFileSync(path.join(DIST, 'index.html'), fullHtml, 'utf8')
  if (fs.existsSync(STANDALONE_DIR) && !args.has('--no-root')) {
    const fullOut = path.join(STANDALONE_DIR, 'dubias-checker.html')
    fs.writeFileSync(fullOut, fullHtml, 'utf8')
    console.log(`Built ${fullOut} (${(fullHtml.length / (1024 * 1024)).toFixed(2)} MB)`)
  }
} else {
  // Fallback when /tmp/dubias-data is absent (e.g. fresh clone)
  fs.writeFileSync(path.join(DIST, 'index.html'), liteHtml, 'utf8')
  console.log(`Built ${path.join(DIST, 'index.html')} (${(liteHtml.length / 1024).toFixed(1)} KB, lite — embedded data not found)`)
}
