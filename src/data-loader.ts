import { decompress } from 'fzstd'
import { getEngine, type DubiasEngine } from './dubias-engine'
import type { SharedDetector } from './dubias/shared-detector'
import type { Bank } from './dubias/types'
import { idbGet, idbSet, STORE_SNAPSHOTS } from './idb'

export interface BundleMeta {
  schema?: string
  detector_schema?: string
  built_at: string
  models: Bank['models']
  files?: Record<string, { parts: string[]; bytes: number; sha256: string }>
}

export interface LoadedBank {
  bank: Bank
  detector: SharedDetector
  source: 'embedded' | 'cache' | 'network' | 'local'
  sourceDetail: string
  builtAt: string
  sha256: string
  detectorSchema: string
  modelCount: number
  verifiedOnline: boolean
  checkedAt: number
  warning?: string
}

export type LoadStatus =
  | { state: 'idle'; hasEmbedded: boolean; embeddedMeta: BundleMeta | null }
  | { state: 'checking'; label: string }
  | { state: 'decoding'; label: string }
  | { state: 'downloading'; loaded: number; total: number; source: string }
  | { state: 'ready'; data: LoadedBank }
  | { state: 'error'; message: string; hasEmbedded: boolean }

const SNAPSHOT_KEY = 'latest'

interface CachedSnapshot {
  bundleJson: string
  zstBytes: ArrayBuffer
  savedAt: number
  sourceUrl: string
  sha256: string
  detectorFile?: string
}

export function getEmbeddedMeta(): BundleMeta | null {
  try {
    const el = document.getElementById('embedded-bundle')
    if (!el || !el.textContent || !el.textContent.trim()) return null
    return JSON.parse(el.textContent) as BundleMeta
  } catch {
    return null
  }
}

export function hasEmbeddedDetector(): boolean {
  const el = document.getElementById('embedded-detector-zst')
  return Boolean(el && el.textContent && el.textContent.trim().length > 100 && getEmbeddedMeta())
}

function readEmbeddedZstBytes(): Uint8Array | null {
  const el = document.getElementById('embedded-detector-zst')
  if (!el || !el.textContent || !el.textContent.trim()) return null
  const clean = el.textContent.replace(/\s+/g, '')
  const bin = atob(clean)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

function isZstd(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd
}

const nextFrame = () => new Promise<void>(r => setTimeout(r, 16))

function assemble(
  engine: DubiasEngine,
  bundle: BundleMeta,
  rawOrZst: Uint8Array,
  source: LoadedBank['source'],
  sourceDetail: string,
  verifiedOnline: boolean,
  warning?: string
): LoadedBank {
  const raw = isZstd(rawOrZst) ? decompress(rawOrZst) : rawOrZst
  const detector = engine.decodeDetector(raw)
  const bank = bundle as unknown as Bank
  if (!Array.isArray(bank?.models) || !engine.supportsSharedDetector(bank, detector)) {
    throw new Error('База моделей (bundle.json) не соответствует файлу детектора.')
  }
  const detFile = engine.dataConfig.detectorFile
  const sha256 = bundle.files?.[detFile]?.sha256 || detector.base_sha256 || ''
  return {
    bank,
    detector,
    source,
    sourceDetail,
    builtAt: bundle.built_at || detector.bank_built_at || '',
    sha256,
    detectorSchema: bundle.detector_schema || engine.dataConfig.detectorSchema,
    modelCount: bank.models.length,
    verifiedOnline,
    checkedAt: Date.now(),
    warning,
  }
}

async function fetchStream(url: string, onBytes?: (n: number) => void, timeoutMs = 60_000): Promise<Uint8Array> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    if (!res.body || !onBytes) {
      const buf = new Uint8Array(await res.arrayBuffer())
      onBytes?.(buf.length)
      return buf
    }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        onBytes(value.length)
      }
    }
    return concatBytes(chunks)
  } finally {
    clearTimeout(timer)
  }
}

async function fetchRemoteBundle(
  sources: readonly string[]
): Promise<{ bundle: BundleMeta; bundleJson: string; source: string; hostLabel: string }> {
  const errors: string[] = []
  for (const rawSource of sources) {
    const source = rawSource.endsWith('/') ? rawSource : `${rawSource}/`
    const hostLabel = (() => { try { return new URL(source).host } catch { return source } })()
    try {
      const bytes = await fetchStream(`${source}bundle.json?t=${Date.now()}`, undefined, 10_000)
      const bundleJson = new TextDecoder().decode(bytes)
      const bundle = JSON.parse(bundleJson) as BundleMeta
      if (!bundle || !Array.isArray(bundle.models) || !bundle.files) {
        throw new Error('некорректный bundle.json')
      }
      return { bundle, bundleJson, source, hostLabel }
    } catch (err) {
      errors.push(`${hostLabel}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  throw new Error(errors.join('; '))
}

async function loadLocalFallback(
  engine: DubiasEngine,
  cached: CachedSnapshot | null,
  warning: string,
  onStatus?: (s: LoadStatus) => void
): Promise<LoadedBank> {
  const embeddedMeta = getEmbeddedMeta()
  const embeddedTime = embeddedMeta?.built_at ? Date.parse(embeddedMeta.built_at) : 0
  let cachedMeta: BundleMeta | null = null
  try { cachedMeta = cached ? (JSON.parse(cached.bundleJson) as BundleMeta) : null } catch {}
  const cachedTime = cachedMeta?.built_at ? Date.parse(cachedMeta.built_at) : 0

  if (cached && cachedMeta && cachedTime >= embeddedTime) {
    onStatus?.({ state: 'decoding', label: 'Загрузка кэшированной базы…' })
    await nextFrame()
    const data = assemble(engine, cachedMeta, new Uint8Array(cached.zstBytes), 'cache', `Офлайн · кэш`, false, warning)
    onStatus?.({ state: 'ready', data })
    return data
  }
  if (embeddedMeta && hasEmbeddedDetector()) {
    onStatus?.({ state: 'decoding', label: 'Распаковка встроенной базы…' })
    await nextFrame()
    const zst = readEmbeddedZstBytes()
    if (zst) {
      const data = assemble(engine, embeddedMeta, zst, 'embedded', 'Офлайн · встроенная', false, warning)
      onStatus?.({ state: 'ready', data })
      return data
    }
  }
  const msg = `Нет подключения к базе Dubias (${warning})`
  onStatus?.({ state: 'error', message: msg, hasEmbedded: false })
  throw new Error(msg)
}

/**
 * Checks remote `bundle.json` (with `cache: 'no-store'` + cache-buster) on EVERY open.
 * - If remote SHA-256 matches IndexedDB or embedded snapshot (and not forced), reuses local bytes immediately
 *   and marks the bank `verifiedOnline: true` without re-downloading ~7.3 MB.
 * - If remote SHA-256 changed, streams the new `.zst` chunks immediately and updates IndexedDB.
 * - If offline, falls back cleanly to the newest local snapshot (IndexedDB or embedded).
 */
export async function syncLatestBank(
  engine: DubiasEngine = getEngine(),
  onStatus?: (s: LoadStatus) => void,
  force = false
): Promise<{ data: LoadedBank; updated: boolean }> {
  onStatus?.({ state: 'checking', label: 'Проверка базы моделей…' })
  const cached = await idbGet<CachedSnapshot>(STORE_SNAPSHOTS, SNAPSHOT_KEY)
  const embeddedMeta = getEmbeddedMeta()
  const detFile = engine.dataConfig.detectorFile

  let remote: { bundle: BundleMeta; bundleJson: string; source: string; hostLabel: string }
  try {
    remote = await fetchRemoteBundle(engine.dataConfig.dataUrls)
  } catch (err) {
    const warn = err instanceof Error ? err.message : String(err)
    const fallback = await loadLocalFallback(engine, cached, warn, onStatus)
    return { data: fallback, updated: false }
  }

  const fileEntry = remote.bundle.files?.[detFile] || remote.bundle.files?.['shared_detector.bin']
  if (!fileEntry?.parts?.length) {
    const fallback = await loadLocalFallback(engine, cached, `в bundle.json нет ${detFile}`, onStatus)
    return { data: fallback, updated: false }
  }
  const remoteSha = fileEntry.sha256
  const embeddedSha = embeddedMeta?.files?.[detFile]?.sha256 || embeddedMeta?.files?.['shared_detector.bin']?.sha256 || ''

  // Reuse IndexedDB if SHA matches
  if (!force && cached && cached.sha256 === remoteSha) {
    try {
      onStatus?.({ state: 'decoding', label: 'Распаковка актуальной базы…' })
      await nextFrame()
      const data = assemble(engine, remote.bundle, new Uint8Array(cached.zstBytes), 'cache', remote.hostLabel, true)
      onStatus?.({ state: 'ready', data })
      return { data, updated: false }
    } catch {
      // Corrupt cache — re-download below
    }
  }

  // Reuse embedded snapshot if SHA matches
  if (!force && embeddedSha && embeddedSha === remoteSha && hasEmbeddedDetector()) {
    try {
      onStatus?.({ state: 'decoding', label: 'Распаковка актуальной базы…' })
      await nextFrame()
      const zst = readEmbeddedZstBytes()
      if (zst) {
        const data = assemble(engine, remote.bundle, zst, 'embedded', `${remote.hostLabel} (совпадает со встроенной)`, true)
        onStatus?.({ state: 'ready', data })
        return { data, updated: false }
      }
    } catch {
      // Re-download below
    }
  }

  // Download new detector chunks
  const total = fileEntry.bytes || 7_300_000
  let loadedBytes = 0
  let lastReport = 0
  onStatus?.({ state: 'downloading', loaded: 0, total, source: remote.hostLabel })

  try {
    const parts = await Promise.all(
      fileEntry.parts.map((part) =>
        fetchStream(`${remote.source}chunks/${part}`, (n) => {
          loadedBytes += n
          const now = Date.now()
          if (now - lastReport > 60 || loadedBytes >= total) {
            lastReport = now
            onStatus?.({ state: 'downloading', loaded: Math.min(loadedBytes, total), total, source: remote.hostLabel })
          }
        }, 120_000)
      )
    )
    const zstBytes = concatBytes(parts)
    onStatus?.({ state: 'decoding', label: 'Проверка и декодирование новой базы…' })
    await nextFrame()
    const data = assemble(engine, remote.bundle, zstBytes, 'network', remote.hostLabel, true)

    await idbSet<CachedSnapshot>(STORE_SNAPSHOTS, SNAPSHOT_KEY, {
      bundleJson: remote.bundleJson,
      zstBytes: zstBytes.buffer.slice(zstBytes.byteOffset, zstBytes.byteOffset + zstBytes.byteLength) as ArrayBuffer,
      savedAt: Date.now(),
      sourceUrl: remote.hostLabel,
      sha256: remoteSha,
      detectorFile: detFile,
    })

    const wasUpdated = Boolean(cached && cached.sha256 !== remoteSha) || Boolean(!cached && embeddedSha && embeddedSha !== remoteSha)
    onStatus?.({ state: 'ready', data })
    return { data, updated: wasUpdated }
  } catch (err) {
    const warn = err instanceof Error ? err.message : String(err)
    const fallback = await loadLocalFallback(engine, cached, warn, onStatus)
    return { data: fallback, updated: false }
  }
}

/** Load user-selected local files: bundle.json (or unified_bank.json) + shared_detector.bin (or .zst chunks). */
export async function loadLocalBankFiles(files: FileList | File[], onStatus?: (s: LoadStatus) => void): Promise<LoadedBank> {
  const list = Array.from(files)
  const jsonFile = list.find(f => /\.json$/i.test(f.name))
  const binFiles = list
    .filter(f => /\.(bin|zst)$/i.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

  if (!jsonFile || !binFiles.length) {
    throw new Error('Выберите одновременно bundle.json (или unified_bank.json) и shared_detector.bin (или .zst-чанки).')
  }
  onStatus?.({ state: 'decoding', label: 'Чтение локальных файлов базы…' })
  await nextFrame()
  const bundleJson = await jsonFile.text()
  const bundle = JSON.parse(bundleJson) as BundleMeta
  const parts = await Promise.all(binFiles.map(async f => new Uint8Array(await f.arrayBuffer())))
  const combined = concatBytes(parts)
  const data = assemble(getEngine(), bundle, combined, 'local', `Локально (${binFiles.map(f => f.name).join(', ')})`, false)
  onStatus?.({ state: 'ready', data })
  return data
}
