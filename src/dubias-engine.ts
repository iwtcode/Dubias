import { transform } from 'sucrase'
import * as fzstd from 'fzstd'
import { generateChallenges as bundledGenerateChallenges, LANGUAGES as BUNDLED_LANGUAGES } from './dubias/challenge-browser.js'
import { decodeDetector as bundledDecodeDetector } from './dubias/detector-codec'
import { parseNumbers as bundledParseNumbers } from './dubias/fingerprint-core.js'
import { getRerankError, initRerank as bundledInitRerank } from './dubias/rerank'
import {
  analyzeSharedOutputs as bundledAnalyzeSharedOutputs,
  supportsSharedDetector as bundledSupportsSharedDetector,
  type SharedDetector,
} from './dubias/shared-detector'
import type { Analysis, Bank } from './dubias/types'
import { idbGet, idbSet, STORE_ENGINE } from './idb'
import type { DubiasChallenge } from './storage'

declare const __DUBIAS_BUILD_SHA__: string | undefined
declare const __DUBIAS_BUILD_DATE__: string | undefined
declare const __DUBIAS_BUILD_MSG__: string | undefined

const BUNDLED_SHA = typeof __DUBIAS_BUILD_SHA__ === 'string' ? __DUBIAS_BUILD_SHA__ : ''
const BUNDLED_DATE = typeof __DUBIAS_BUILD_DATE__ === 'string' ? __DUBIAS_BUILD_DATE__ : ''
const BUNDLED_MSG = typeof __DUBIAS_BUILD_MSG__ === 'string' ? __DUBIAS_BUILD_MSG__ : ''

export const REPO_OWNER = 'Ikaleio'
export const REPO_NAME = 'dubias'
export const REPO_BRANCH = 'main'
export const GITHUB_COMMIT_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/commits/${REPO_BRANCH}`

export interface UpstreamDataConfig {
  dataSchema: string
  detectorSchema: string
  detectorFile: string
  dataUrls: string[]
}

export const FALLBACK_DATA_CONFIG: UpstreamDataConfig = {
  dataSchema: 'lmfpd-data-v1',
  detectorSchema: 'shared-detector-v2',
  detectorFile: 'shared_detector.bin',
  dataUrls: [
    'https://lm.ikale.io/data/',
    'https://cdn.jsdelivr.net/npm/lmfpd-data@latest/',
    'https://cdn.jsdmirror.com/npm/lmfpd-data@latest/',
  ],
}

export interface EngineMeta {
  source: 'github' | 'jsdelivr' | 'esm.sh' | 'cache' | 'bundled'
  ref: string
  fullSha: string
  commitDate: string
  commitMessage: string
  checkedAt: number
  verifiedOnline: boolean
  filesLoaded: number
  languageCount: number
  wasmAvailable: boolean | null // null = not probed yet
  wasmError?: string
  warning?: string
}

export interface DubiasEngine {
  generateChallenges: (count?: number, usedLengths?: number[], langCode?: string) => DubiasChallenge[]
  parseNumbers: (text: string) => number[]
  decodeDetector: (bytes: Uint8Array) => SharedDetector
  supportsSharedDetector: (bank: Bank, detector: SharedDetector) => boolean
  analyzeSharedOutputs: (
    outputs: { text: string; expected_count?: number }[],
    bank: Bank,
    detector: SharedDetector,
    options?: { allowPartial?: boolean }
  ) => Analysis
  prepareRerank: () => Promise<boolean>
  dataConfig: UpstreamDataConfig
  meta: EngineMeta
}

export type EngineSyncState =
  | { state: 'checking'; label: string }
  | { state: 'ready'; engine: DubiasEngine; updated: boolean }

interface CachedEngine {
  fullSha: string
  etag: string
  commitDate: string
  commitMessage: string
  files: Record<string, string>
  dataConfig: UpstreamDataConfig
  savedAt: number
  source: 'github' | 'jsdelivr'
}

const ENTRY_PATHS = [
  'shared/challenge-browser.js',
  'shared/fingerprint-core.js',
  'shared/detector-codec.ts',
  'shared/shared-detector.ts',
] as const

const CONFIG_PATHS = [
  'sdk/ts/src/data.ts',
  'sdk/ts/src/types.ts',
] as const

const ENGINE_CACHE_KEY = 'latest'

// Expose bundled fzstd on globalThis in case a future upstream shared/*.ts imports 'fzstd'
;(globalThis as unknown as Record<string, unknown>).__dubiasFzstd = fzstd

let wasmProbeCache: Promise<{ ok: boolean; error?: string }> | null = null

export function probeWasmSupport(): Promise<{ ok: boolean; error?: string }> {
  if (wasmProbeCache) return wasmProbeCache
  if (typeof WebAssembly === 'undefined' || typeof WebAssembly.instantiate !== 'function') {
    wasmProbeCache = Promise.resolve({ ok: false, error: 'WebAssembly не поддерживается браузером' })
    return wasmProbeCache
  }
  // Minimal valid 8-byte WASM binary header
  const emptyWasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
  wasmProbeCache = Promise.resolve()
    .then(() => WebAssembly.instantiate(emptyWasm))
    .then(() => ({ ok: true }))
    .catch((err) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
  return wasmProbeCache
}

function isWasmError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /WebAssembly|Content Security Policy|unsafe-eval|wasm/i.test(msg)
}

function stripRerank(det: SharedDetector): SharedDetector {
  return det && det.rerank ? { ...det, rerank: undefined } : det
}

function createBundledEngine(warning?: string, verifiedOnline = false): DubiasEngine {
  const engine: DubiasEngine = {
    generateChallenges: (count = 3, usedLengths = [], langCode = 'auto') =>
      bundledGenerateChallenges(count, usedLengths, langCode) as DubiasChallenge[],
    parseNumbers: (text: string) => bundledParseNumbers(text) as number[],
    decodeDetector: bundledDecodeDetector,
    supportsSharedDetector: bundledSupportsSharedDetector,
    analyzeSharedOutputs: (outputs, bank, det, options) => {
      const useDet = engine.meta.wasmAvailable === true ? det : stripRerank(det)
      try {
        return bundledAnalyzeSharedOutputs(outputs, bank, useDet, options)
      } catch (err) {
        if (isWasmError(err) && det?.rerank) {
          engine.meta.wasmAvailable = false
          engine.meta.wasmError = err instanceof Error ? err.message : String(err)
          return bundledAnalyzeSharedOutputs(outputs, bank, stripRerank(det), options)
        }
        throw err
      }
    },
    prepareRerank: async () => {
      if (engine.meta.wasmAvailable !== null) return engine.meta.wasmAvailable
      const ok = await bundledInitRerank()
      engine.meta.wasmAvailable = ok
      engine.meta.wasmError = ok ? undefined : (getRerankError() || 'WebAssembly недоступен')
      return ok
    },
    dataConfig: { ...FALLBACK_DATA_CONFIG, dataUrls: [...FALLBACK_DATA_CONFIG.dataUrls] },
    meta: {
      source: 'bundled',
      ref: BUNDLED_SHA ? BUNDLED_SHA.slice(0, 7) : 'embedded',
      fullSha: BUNDLED_SHA,
      commitDate: BUNDLED_DATE,
      commitMessage: BUNDLED_MSG,
      checkedAt: Date.now(),
      verifiedOnline,
      filesLoaded: 7,
      languageCount: Object.keys(BUNDLED_LANGUAGES || {}).length || 11,
      wasmAvailable: null,
      warning,
    },
  }
  return engine
}

let activeEngine: DubiasEngine = createBundledEngine()
let activeBlobUrls: string[] = []

export function getEngine(): DubiasEngine {
  return activeEngine
}

export function getBundledSha(): string {
  return BUNDLED_SHA
}

// ─── Networking helpers ──────────────────────────────────────────────────────
function rawUrlFor(host: 'github' | 'jsdelivr', ref: string, repoPath: string, cacheBust: boolean): string {
  const clean = repoPath.replace(/^\/+/, '')
  const base = host === 'github'
    ? `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${ref}/${clean}`
    : `https://cdn.jsdelivr.net/gh/${REPO_OWNER}/${REPO_NAME}@${ref}/${clean}`
  return cacheBust ? `${base}?t=${Date.now()}` : base
}

async function fetchText(url: string, timeoutMs = 10_000, headers?: Record<string, string>, noStore = true): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      cache: noStore ? 'no-store' : 'no-cache',
      headers,
    })
  } finally {
    clearTimeout(timer)
  }
}

async function fetchRepoFile(
  repoPath: string,
  ref: string,
  preferredHost: 'github' | 'jsdelivr',
  cacheBust: boolean
): Promise<{ text: string; host: 'github' | 'jsdelivr' } | null> {
  const hosts: ('github' | 'jsdelivr')[] = preferredHost === 'github' ? ['github', 'jsdelivr'] : ['jsdelivr', 'github']
  for (const host of hosts) {
    try {
      const res = await fetchText(rawUrlFor(host, ref, repoPath, cacheBust), 10_000)
      if (res.ok) return { text: await res.text(), host }
      if (res.status === 404) return null
    } catch {
      // Try next host
    }
  }
  return null
}

// ─── Path & source-code helpers ──────────────────────────────────────────────
function resolveRepoPath(fromFile: string, specifier: string): string {
  if (specifier.startsWith('@lmfpd/shared/')) {
    return `shared/${specifier.slice('@lmfpd/shared/'.length)}`
  }
  const parts = fromFile.split('/')
  parts.pop()
  for (const seg of specifier.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return parts.join('/')
}

function candidatePathsFor(resolved: string): string[] {
  if (resolved.endsWith('.ts')) return [resolved]
  if (resolved.endsWith('.js')) return [resolved, resolved.slice(0, -3) + '.ts']
  return [`${resolved}.ts`, `${resolved}.js`, `${resolved}/index.ts`, `${resolved}/index.js`]
}

/** Mask JS comments (and template/string bodies) with spaces? Actually only mask comments so import/export inside comments aren't rewritten. */
function maskComments(code: string): string {
  let out = ''
  let i = 0
  const n = code.length
  while (i < n) {
    const ch = code[i]
    const next = code[i + 1]
    // String literal
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch
      out += ch
      i++
      while (i < n) {
        const c = code[i]
        out += c
        i++
        if (c === '\\' && i < n) { out += code[i]; i++; continue }
        if (c === quote) break
      }
      continue
    }
    // Single-line comment
    if (ch === '/' && next === '/') {
      out += '  '
      i += 2
      while (i < n && code[i] !== '\n') { out += ' '; i++ }
      continue
    }
    // Multi-line comment
    if (ch === '/' && next === '*') {
      out += '  '
      i += 2
      while (i < n) {
        if (code[i] === '*' && code[i + 1] === '/') { out += '  '; i += 2; break }
        out += code[i] === '\n' ? '\n' : ' '
        i++
      }
      continue
    }
    out += ch
    i++
  }
  return out
}

interface ImportMatch {
  start: number
  end: number
  specifier: string
}

const IMPORT_RE = /(?:^|[;\n])\s*(?:import|export)\s+(?:(?:\*\s+as\s+\w+|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+))?|\{[^}]*\}|\*)\s+from\s+)?(['"])([^'"]+)\1/g

function scanImports(js: string): ImportMatch[] {
  const masked = maskComments(js)
  const hits: ImportMatch[] = []
  let m: RegExpExecArray | null
  IMPORT_RE.lastIndex = 0
  while ((m = IMPORT_RE.exec(masked)) !== null) {
    const quote = m[1]
    const spec = m[2]
    const full = m[0]
    const relIdx = full.lastIndexOf(quote + spec + quote)
    if (relIdx === -1) continue
    const start = m.index + relIdx + 1
    const end = start + spec.length
    hits.push({ start, end, specifier: spec })
  }
  return hits
}

function stripTypeScript(repoPath: string, source: string): string {
  if (!/\.tsx?$/i.test(repoPath)) return source
  return transform(source, {
    transforms: ['typescript'],
    disableESTransforms: true,
    filePath: repoPath,
  }).code
}

/**
 * Replace synchronous `new WebAssembly.Instance(new WebAssembly.Module(...))` calls
 * with a top-level `await WebAssembly.instantiate(...)` so Chromium's 4 KB main-thread
 * sync WASM compile limit never fires on `shared/rerank.ts`.
 */
function patchSyncWasm(js: string): string {
  const needle = /new\s+WebAssembly\.Instance\s*\(\s*new\s+WebAssembly\.Module\s*\(/g
  if (!needle.test(js)) return js

  // Find default base64 wasm import (e.g. `import wasm from './rerank-wasm'`)
  const wasmImp = js.match(/import\s+(\w+)\s+from\s+(['"])([^'"]*wasm[^'"]*)\2\s*;?/)
  if (!wasmImp) return js

  const wasmVar = wasmImp[1]
  // Replace every balanced `new WebAssembly.Instance(new WebAssembly.Module(...))` with `__dubiasWasmInst`
  let patched = ''
  let idx = 0
  needle.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = needle.exec(js)) !== null) {
    patched += js.slice(idx, m.index)
    // Walk from the opening `(` of `Instance(` to its matching `)`
    const openPos = js.indexOf('(', m.index)
    let depth = 0
    let endPos = openPos
    for (; endPos < js.length; endPos++) {
      if (js[endPos] === '(') depth++
      else if (js[endPos] === ')') {
        depth--
        if (depth === 0) { endPos++; break }
      }
    }
    patched += '(__dubiasWasmInst || { exports: null })'
    idx = endPos
    needle.lastIndex = endPos
  }
  patched += js.slice(idx)

  // Guard `const api = kernel()` so a missing WASM instance cleanly returns base `scores`
  patched = patched.replace(
    /(\bconst\s+(\w+)\s*=\s*kernel\s*\(\s*\)\s*;?)/g,
    '$1\n  if (!$2) return scores;'
  )

  const prelude = `${wasmImp[0]}
let __dubiasWasmInst = null;
try {
  if (typeof WebAssembly !== 'undefined' && typeof WebAssembly.instantiate === 'function') {
    const __dubiasWasmBytes = Uint8Array.from(atob(${wasmVar}), c => c.charCodeAt(0));
    const __dubiasWasmRes = await WebAssembly.instantiate(__dubiasWasmBytes);
    __dubiasWasmInst = ('instance' in __dubiasWasmRes ? __dubiasWasmRes.instance : __dubiasWasmRes);
    globalThis.__dubiasWasmOk = true;
    globalThis.__dubiasWasmErr = undefined;
  } else {
    globalThis.__dubiasWasmOk = false;
    globalThis.__dubiasWasmErr = 'WebAssembly не поддерживается браузером';
  }
} catch (__e) {
  globalThis.__dubiasWasmOk = false;
  globalThis.__dubiasWasmErr = __e instanceof Error ? __e.message : String(__e);
  __dubiasWasmInst = null;
}
`
  return patched.replace(wasmImp[0], prelude)
}

function patchChallengeBrowser(js: string): string {
  // 1. Safe UUID fallback for non-secure contexts
  let out = js.replace(
    /crypto\.randomUUID\(\)/g,
    `((globalThis.crypto&&typeof globalThis.crypto.randomUUID==='function')?globalThis.crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return(c==='x'?r:(r&3|8)).toString(16);}))`
  )
  // 2. Expose optional language lookup hook if upstream retains `LANGUAGES`, `uniqueLengths`, `choose`
  out += `
export function __dubiasLangKeys() {
  try { return typeof LANGUAGES === 'object' && LANGUAGES ? Object.keys(LANGUAGES) : []; } catch { return []; }
}
export function __dubiasGenerateForLang(count, usedLengths, langCode) {
  try {
    if (typeof LANGUAGES !== 'object' || !LANGUAGES || !LANGUAGES[langCode]) return null;
    if (typeof uniqueLengths !== 'function' || typeof choose !== 'function') return null;
    const language = LANGUAGES[langCode];
    const mkId = () => (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function')
      ? globalThis.crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
    return uniqueLengths(count, usedLengths || []).map((length, index) => ({
      id: 'probe-' + (index + 1) + '-' + mkId(),
      lang: langCode,
      expected_count: length,
      prompt: [
        choose(language.openings),
        language.request(choose(language.actions), length),
        language.rules,
        choose(language.endings),
        choose(language.separators),
        language.start,
      ].join(language.space),
    }));
  } catch { return null; }
}
`
  return out
}

function inferLangFromPrompt(prompt: string): string {
  if (/[а-яёА-ЯЁ]/.test(prompt)) return 'ru'
  if (/[\u3040-\u30ff]/.test(prompt)) return 'ja'
  if (/[\uac00-\ud7af]/.test(prompt)) return 'ko'
  if (/[\u4e00-\u9fff]/.test(prompt)) return 'zh'
  if (/[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(prompt)) return 'vi'
  if (/[äöüßÄÖÜ]/.test(prompt)) return 'de'
  if (/[ñ¿¡]/.test(prompt) || /\b(?:elige|enteros|entre|números|sin)\b/i.test(prompt) && !/\b(?:scegli|numeri|senza|não|números inteiros)\b/i.test(prompt)) return 'es'
  if (/[ãõÃÕ]|\b(?:não|você|inteiros|escolha|números)\b/i.test(prompt) && !/\b(?:elige|sin)\b/i.test(prompt)) return 'pt'
  if (/[ëîïûœç]/i.test(prompt) || /\b(?:veuillez|entiers|choisissez|aucun|valeurs|sans)\b/i.test(prompt)) return 'fr'
  if (/[àèéìòù]/i.test(prompt) || /\b(?:scegli|interi|numeri|senza|registra)\b/i.test(prompt)) return 'it'
  return 'en'
}

function extractDataConfig(dataTs?: string, typesTs?: string): UpstreamDataConfig {
  const cfg: UpstreamDataConfig = {
    dataSchema: FALLBACK_DATA_CONFIG.dataSchema,
    detectorSchema: FALLBACK_DATA_CONFIG.detectorSchema,
    detectorFile: FALLBACK_DATA_CONFIG.detectorFile,
    dataUrls: [...FALLBACK_DATA_CONFIG.dataUrls],
  }
  const combined = `${dataTs || ''}\n${typesTs || ''}`
  const mData = combined.match(/\bDATA_SCHEMA\s*=\s*['"]([^'"]+)['"]/)
  if (mData) cfg.dataSchema = mData[1]
  const mDet = combined.match(/\bDETECTOR_SCHEMA\s*=\s*['"]([^'"]+)['"]/)
  if (mDet) cfg.detectorSchema = mDet[1]
  const mFile = combined.match(/\bDETECTOR\s*=\s*['"]([^'"]+\.bin)['"]/)
  if (mFile) cfg.detectorFile = mFile[1]

  const mUrls = combined.match(/\bDEFAULT_DATA_URLS[^=]*=\s*\[([\s\S]*?)\]/)
  if (mUrls) {
    const found = Array.from(mUrls[1].matchAll(/['"](https:\/\/[^'"]+)['"]/g), m => m[1])
      .map(u => (u.endsWith('/') ? u : `${u}/`))
    if (found.length) {
      // Merge jsDelivr mirror if not already listed so global reliability stays high
      const merged = [...found]
      if (!merged.some(u => u.includes('cdn.jsdelivr.net'))) {
        merged.splice(Math.min(1, merged.length), 0, 'https://cdn.jsdelivr.net/npm/lmfpd-data@latest/')
      }
      cfg.dataUrls = Array.from(new Set(merged))
    }
  }
  return cfg
}

// ─── Graph fetch & Blob ESM compilation ──────────────────────────────────────
async function fetchModuleGraph(
  ref: string,
  cacheBust: boolean,
  onProgress?: (msg: string) => void
): Promise<{ files: Record<string, string>; dataConfig: UpstreamDataConfig; host: 'github' | 'jsdelivr' }> {
  const files: Record<string, string> = {}
  const visited = new Set<string>()
  const queue: string[] = [...ENTRY_PATHS]
  let usedHost: 'github' | 'jsdelivr' = 'github'

  // Fetch config files in parallel best-effort
  const configPromise = Promise.all(
    CONFIG_PATHS.map(p => fetchRepoFile(p, ref, 'github', cacheBust).catch(() => null))
  )

  while (queue.length > 0) {
    const batch = queue.splice(0, queue.length).filter(p => !visited.has(p))
    if (!batch.length) break
    batch.forEach(p => visited.add(p))
    onProgress?.(`Загрузка кода Dubias (${Object.keys(files).length + batch.length})…`)

    await Promise.all(batch.map(async (reqPath) => {
      const candidates = candidatePathsFor(reqPath)
      let found: { path: string; text: string } | null = null
      for (const cand of candidates) {
        if (files[cand] !== undefined) { found = { path: cand, text: files[cand] }; break }
        const res = await fetchRepoFile(cand, ref, usedHost, cacheBust)
        if (res) {
          usedHost = res.host
          found = { path: cand, text: res.text }
          break
        }
      }
      if (!found) {
        throw new Error(`Не найден файл ${reqPath} в ${REPO_OWNER}/${REPO_NAME}@${ref.slice(0, 7)}`)
      }
      files[found.path] = found.text
      visited.add(found.path)

      // Strip TypeScript first so `import type` statements vanish before discovering deps
      const js = stripTypeScript(found.path, found.text)
      for (const imp of scanImports(js)) {
        const spec = imp.specifier
        if (spec.startsWith('node:')) {
          throw new Error(`Файл ${found.path} использует Node-модуль ${spec}`)
        }
        if (spec === 'fzstd') continue // shimmed via globalThis
        if (spec.startsWith('.') || spec.startsWith('@lmfpd/shared/')) {
          const next = resolveRepoPath(found.path, spec)
          if (!visited.has(next)) queue.push(next)
        } else {
          throw new Error(`Неподдерживаемая внешняя зависимость "${spec}" в ${found.path}`)
        }
      }
    }))

    if (Object.keys(files).length > 35) {
      throw new Error('Слишком большой граф зависимостей (>35 файлов)')
    }
  }

  const [dataRes, typesRes] = await configPromise
  const dataConfig = extractDataConfig(dataRes?.text, typesRes?.text)
  return { files, dataConfig, host: usedHost }
}

function findLoadedPath(files: Record<string, string>, resolved: string): string {
  for (const cand of candidatePathsFor(resolved)) {
    if (Object.prototype.hasOwnProperty.call(files, cand)) return cand
  }
  throw new Error(`Отсутствует модуль ${resolved} в загруженном графе`)
}

async function compileEngineFromFiles(
  files: Record<string, string>,
  dataConfig: UpstreamDataConfig,
  metaBase: Omit<EngineMeta, 'filesLoaded' | 'languageCount' | 'wasmAvailable' | 'wasmError'>
): Promise<{ engine: DubiasEngine; blobUrls: string[] }> {
  const blobUrlMap = new Map<string, string>()
  const createdUrls: string[] = []
  const building = new Set<string>()

  const getFzstdShimUrl = (): string => {
    const key = '__shim_fzstd__'
    const existing = blobUrlMap.get(key)
    if (existing) return existing
    const url = URL.createObjectURL(
      new Blob([`export const decompress = globalThis.__dubiasFzstd.decompress; export default globalThis.__dubiasFzstd;`], {
        type: 'text/javascript',
      })
    )
    blobUrlMap.set(key, url)
    createdUrls.push(url)
    return url
  }

  const buildModuleUrl = (repoPath: string): string => {
    const existing = blobUrlMap.get(repoPath)
    if (existing) return existing
    if (building.has(repoPath)) {
      throw new Error(`Циклический импорт в ${repoPath}`)
    }
    building.add(repoPath)

    let js = stripTypeScript(repoPath, files[repoPath])
    if (repoPath.endsWith('challenge-browser.js')) {
      js = patchChallengeBrowser(js)
    }
    js = patchSyncWasm(js)

    // Rewrite import specifiers from end to start so offsets stay exact
    const imports = scanImports(js).sort((a, b) => b.start - a.start)
    for (const imp of imports) {
      let targetUrl: string
      if (imp.specifier === 'fzstd') {
        targetUrl = getFzstdShimUrl()
      } else if (imp.specifier.startsWith('.') || imp.specifier.startsWith('@lmfpd/shared/')) {
        const resolved = resolveRepoPath(repoPath, imp.specifier)
        const actualPath = findLoadedPath(files, resolved)
        targetUrl = buildModuleUrl(actualPath)
      } else {
        throw new Error(`Неизвестный импорт "${imp.specifier}" в ${repoPath}`)
      }
      js = js.slice(0, imp.start) + targetUrl + js.slice(imp.end)
    }

    const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }))
    blobUrlMap.set(repoPath, url)
    createdUrls.push(url)
    building.delete(repoPath)
    return url
  }

  try {
    const gReset = globalThis as unknown as { __dubiasWasmOk?: boolean; __dubiasWasmErr?: string }
    gReset.__dubiasWasmOk = undefined
    gReset.__dubiasWasmErr = undefined
    const [chUrl, fpUrl, dcUrl, sdUrl] = ENTRY_PATHS.map(p => buildModuleUrl(findLoadedPath(files, p)))
    const [chMod, fpMod, dcMod, sdMod] = await Promise.all([
      import(chUrl),
      import(fpUrl),
      import(dcUrl),
      import(sdUrl),
    ])

    // Smoke-test API contract before activating
    if (typeof chMod.generateChallenges !== 'function') throw new Error('Нет экспорта generateChallenges')
    if (typeof fpMod.parseNumbers !== 'function') throw new Error('Нет экспорта parseNumbers')
    if (typeof dcMod.decodeDetector !== 'function') throw new Error('Нет экспорта decodeDetector')
    if (typeof sdMod.analyzeSharedOutputs !== 'function') throw new Error('Нет экспорта analyzeSharedOutputs')
    if (typeof sdMod.supportsSharedDetector !== 'function') throw new Error('Нет экспорта supportsSharedDetector')

    const parsedTest = fpMod.parseNumbers('12, 45, 99')
    if (!Array.isArray(parsedTest) || parsedTest.length !== 3 || parsedTest[0] !== 12) {
      throw new Error('Smoke-тест parseNumbers не пройден')
    }
    const sample = chMod.generateChallenges(1, [])
    if (!Array.isArray(sample) || !sample[0]?.prompt || typeof sample[0]?.expected_count !== 'number') {
      throw new Error('Smoke-тест generateChallenges не пройден')
    }

    const langKeys: string[] = typeof chMod.__dubiasLangKeys === 'function' ? chMod.__dubiasLangKeys() : []

    const g = globalThis as unknown as { __dubiasWasmOk?: boolean; __dubiasWasmErr?: string }
    const wasmOk = g.__dubiasWasmOk === false ? false : true
    const wasmErr = g.__dubiasWasmOk === false ? g.__dubiasWasmErr : undefined

    const engine: DubiasEngine = {
      generateChallenges: (count = 3, usedLengths = [], langCode = 'auto') => {
        if (langCode && langCode !== 'auto' && typeof chMod.__dubiasGenerateForLang === 'function') {
          const custom = chMod.__dubiasGenerateForLang(count, usedLengths, langCode)
          if (Array.isArray(custom) && custom.length === count) return custom as DubiasChallenge[]
        }
        const raw = chMod.generateChallenges(count, usedLengths) as Array<Partial<DubiasChallenge>>
        return raw.map((item, idx) => ({
          id: String(item.id || `probe-${idx + 1}-${Date.now()}`),
          lang: String(item.lang || inferLangFromPrompt(String(item.prompt || ''))),
          expected_count: Number(item.expected_count || 300),
          prompt: String(item.prompt || ''),
        }))
      },
      parseNumbers: (text: string) => fpMod.parseNumbers(text) as number[],
      decodeDetector: (bytes: Uint8Array) => dcMod.decodeDetector(bytes) as SharedDetector,
      supportsSharedDetector: (bank: Bank, det: SharedDetector) => Boolean(sdMod.supportsSharedDetector(bank, det)),
      analyzeSharedOutputs: (outputs, bank, det, options) => {
        const useDet = engine.meta.wasmAvailable === true ? det : stripRerank(det)
        try {
          return sdMod.analyzeSharedOutputs(outputs, bank, useDet, options) as Analysis
        } catch (err) {
          if (isWasmError(err) && det?.rerank) {
            engine.meta.wasmAvailable = false
            engine.meta.wasmError = err instanceof Error ? err.message : String(err)
            return sdMod.analyzeSharedOutputs(outputs, bank, stripRerank(det), options) as Analysis
          }
          throw err
        }
      },
      prepareRerank: async () => Boolean(engine.meta.wasmAvailable),
      dataConfig,
      meta: {
        ...metaBase,
        filesLoaded: Object.keys(files).length,
        languageCount: langKeys.length || 11,
        wasmAvailable: wasmOk,
        wasmError: wasmErr,
      },
    }
    return { engine, blobUrls: createdUrls }
  } catch (err) {
    createdUrls.forEach(u => { try { URL.revokeObjectURL(u) } catch {} })
    throw err
  }
}

async function loadViaEsmSh(
  ref: string,
  dataConfig: UpstreamDataConfig,
  metaBase: Omit<EngineMeta, 'source' | 'filesLoaded' | 'languageCount' | 'wasmAvailable' | 'wasmError'>
): Promise<DubiasEngine> {
  const base = `https://esm.sh/gh/${REPO_OWNER}/${REPO_NAME}@${ref.slice(0, 12)}`
  const [chMod, fpMod, dcMod, sdMod] = await Promise.all([
    import(`${base}/shared/challenge-browser.js`),
    import(`${base}/shared/fingerprint-core.js`),
    import(`${base}/shared/detector-codec.ts`),
    import(`${base}/shared/shared-detector.ts`),
  ])
  if (typeof chMod.generateChallenges !== 'function' || typeof sdMod.analyzeSharedOutputs !== 'function') {
    throw new Error('esm.sh: отсутствуют ожидаемые экспорты')
  }
  // esm.sh bundles upstream sync WebAssembly.Module; use official pure-JS calibration.tau under strict CSP
  return {
    generateChallenges: (count = 3, usedLengths = [], langCode = 'auto') => {
      if (langCode && langCode !== 'auto') {
        // Fallback to bundled template for explicit ru/en while 'auto' always uses upstream
        return bundledGenerateChallenges(count, usedLengths, langCode) as DubiasChallenge[]
      }
      const raw = chMod.generateChallenges(count, usedLengths) as Array<Partial<DubiasChallenge>>
      return raw.map((item, idx) => ({
        id: String(item.id || `probe-${idx + 1}-${Date.now()}`),
        lang: String(item.lang || inferLangFromPrompt(String(item.prompt || ''))),
        expected_count: Number(item.expected_count || 300),
        prompt: String(item.prompt || ''),
      }))
    },
    parseNumbers: (text: string) => fpMod.parseNumbers(text) as number[],
    decodeDetector: (bytes: Uint8Array) => dcMod.decodeDetector(bytes) as SharedDetector,
    supportsSharedDetector: (bank: Bank, det: SharedDetector) => Boolean(sdMod.supportsSharedDetector(bank, det)),
    analyzeSharedOutputs: (outputs, bank, det, options) =>
      sdMod.analyzeSharedOutputs(outputs, bank, stripRerank(det), options) as Analysis,
    prepareRerank: async () => false,
    dataConfig,
    meta: {
      ...metaBase,
      source: 'esm.sh',
      filesLoaded: 4,
      languageCount: 11,
      wasmAvailable: false,
      wasmError: 'Загружено через esm.sh (ограничение CSP на blob/WASM) — используется базовый калиброванный классификатор.',
    },
  }
}

function activateEngine(engine: DubiasEngine, newBlobUrls: string[]): void {
  const prevUrls = activeBlobUrls
  activeEngine = engine
  activeBlobUrls = newBlobUrls
  // Delay revoking old URLs slightly so any in-flight references settle cleanly
  if (prevUrls.length) {
    setTimeout(() => prevUrls.forEach(u => { try { URL.revokeObjectURL(u) } catch {} }), 5000)
  }
}

/**
 * Checks GitHub `Ikaleio/dubias` `main` on EVERY open.
 * - Uses conditional ETag (`If-None-Match`) so `304 Not Modified` uses 0 GitHub rate-limit quota and 0 bytes.
 * - Falls back to `raw.githubusercontent.com/.../main/` and `cdn.jsdelivr.net/gh/...` if GitHub API is rate-limited.
 * - Compiles TypeScript in-browser with `sucrase`, resolves all relative imports recursively, patches sync WASM
 *   for Chromium's 4 KB main-thread limit, and smoke-tests before swapping.
 * - Falls back cleanly to IndexedDB cached live engine or built-in bundled engine when offline.
 */
export async function syncLatestEngine(
  onStatus?: (s: EngineSyncState) => void,
  force = false
): Promise<{ engine: DubiasEngine; updated: boolean }> {
  onStatus?.({ state: 'checking', label: 'Проверка кода на GitHub…' })
  const cached = await idbGet<CachedEngine>(STORE_ENGINE, ENGINE_CACHE_KEY)

  const activateCached = async (
    verifiedOnline: boolean,
    checkedAt: number,
    warning?: string
  ): Promise<DubiasEngine | null> => {
    if (!cached?.files) return null
    try {
      const { engine, blobUrls } = await compileEngineFromFiles(cached.files, cached.dataConfig || FALLBACK_DATA_CONFIG, {
        source: verifiedOnline ? cached.source : 'cache',
        ref: cached.fullSha ? cached.fullSha.slice(0, 7) : 'main',
        fullSha: cached.fullSha,
        commitDate: cached.commitDate,
        commitMessage: cached.commitMessage,
        checkedAt,
        verifiedOnline,
        warning,
      })
      activateEngine(engine, blobUrls)
      return engine
    } catch {
      return null
    }
  }

  let remoteSha = ''
  let remoteDate = ''
  let remoteMsg = ''
  let remoteEtag = ''
  let apiNotModified = false
  let apiFailedReason = ''

  // Step 1: Check latest commit SHA via GitHub API
  try {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
    if (!force && cached?.etag) headers['If-None-Match'] = cached.etag
    const res = await fetchText(GITHUB_COMMIT_API, 7_000, headers, true)
    if (res.status === 304 && cached?.files) {
      apiNotModified = true
    } else if (res.ok) {
      const data = await res.json()
      remoteSha = String(data?.sha || '')
      remoteDate = String(data?.commit?.committer?.date || data?.commit?.author?.date || '')
      remoteMsg = String(data?.commit?.message || '').split('\n')[0].trim()
      remoteEtag = res.headers.get('etag') || ''
    } else {
      apiFailedReason = `GitHub API HTTP ${res.status}`
    }
  } catch (err) {
    apiFailedReason = err instanceof Error ? err.message : String(err)
  }

  const now = Date.now()

  // Fast path: 304 Not Modified or matching cached SHA (and not forced)
  if (!force && cached && (apiNotModified || (remoteSha && cached.fullSha === remoteSha))) {
    // If already running this exact SHA in memory, just refresh timestamp
    if (activeEngine.meta.source !== 'bundled' && activeEngine.meta.fullSha === cached.fullSha) {
      activeEngine.meta.checkedAt = now
      activeEngine.meta.verifiedOnline = true
      activeEngine.meta.warning = undefined
      onStatus?.({ state: 'ready', engine: activeEngine, updated: false })
      return { engine: activeEngine, updated: false }
    }
    const eng = await activateCached(true, now)
    if (eng) {
      onStatus?.({ state: 'ready', engine: eng, updated: false })
      return { engine: eng, updated: false }
    }
  }

  // Step 2: Download fresh code graph (pinned to commit SHA if known, else mutable `main` branch)
  const targetRef = remoteSha || REPO_BRANCH
  const cacheBust = force || !remoteSha
  try {
    const { files, dataConfig, host } = await fetchModuleGraph(targetRef, cacheBust, (msg) => {
      onStatus?.({ state: 'checking', label: msg })
    })
    onStatus?.({ state: 'checking', label: 'Сборка и проверка модуля Dubias…' })
    const metaBase = {
      source: host,
      ref: remoteSha ? remoteSha.slice(0, 7) : REPO_BRANCH,
      fullSha: remoteSha || '',
      commitDate: remoteDate,
      commitMessage: remoteMsg,
      checkedAt: now,
      verifiedOnline: true,
    }
    let engine: DubiasEngine
    let blobUrls: string[] = []
    try {
      const compiled = await compileEngineFromFiles(files, dataConfig, metaBase)
      engine = compiled.engine
      blobUrls = compiled.blobUrls
    } catch (blobErr) {
      // If strict CSP blocks `import(blob:)` (e.g. script-src without blob:), try HTTPS esm.sh
      try {
        engine = await loadViaEsmSh(targetRef, dataConfig, {
          ref: metaBase.ref,
          fullSha: metaBase.fullSha,
          commitDate: metaBase.commitDate,
          commitMessage: metaBase.commitMessage,
          checkedAt: now,
          verifiedOnline: true,
        })
      } catch {
        throw blobErr
      }
    }

    const wasDifferent = Boolean(remoteSha && cached?.fullSha && cached.fullSha !== remoteSha) ||
      Boolean(remoteSha && !cached && BUNDLED_SHA && remoteSha !== BUNDLED_SHA)

    activateEngine(engine, blobUrls)
    await idbSet<CachedEngine>(STORE_ENGINE, ENGINE_CACHE_KEY, {
      fullSha: remoteSha || '',
      etag: remoteEtag,
      commitDate: remoteDate,
      commitMessage: remoteMsg,
      files,
      dataConfig,
      savedAt: now,
      source: host,
    })
    onStatus?.({ state: 'ready', engine, updated: wasDifferent })
    return { engine, updated: wasDifferent }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    const warn = apiFailedReason && apiFailedReason !== reason
      ? `${reason} (${apiFailedReason})`
      : reason

    // Fallback A: previously cached live engine from IndexedDB
    const cachedEng = await activateCached(false, now, warn)
    if (cachedEng) {
      onStatus?.({ state: 'ready', engine: cachedEng, updated: false })
      return { engine: cachedEng, updated: false }
    }

    // Fallback B: bundled engine inside this HTML file
    const bundled = createBundledEngine(warn, false)
    activateEngine(bundled, [])
    onStatus?.({ state: 'ready', engine: bundled, updated: false })
    return { engine: bundled, updated: false }
  }
}
