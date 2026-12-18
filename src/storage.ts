import type { Analysis } from './dubias/types'

export interface DubiasChallenge {
  id: string
  lang: string
  expected_count: number
  prompt: string
}

export interface RoundAttempt {
  id: string
  index: number
  label?: string
  rawReply: string
  manualMode: boolean
  manualParts: [string, string, string]
  submittedParts: [string, string, string]
  splitMethodLabel: string
  submittedAt: number
  analysis?: Analysis
  error?: string
  bankBuiltAt?: string
  bankModelCount?: number
  engineRef?: string
  wasmDisabled?: boolean
}

export interface ChatRound {
  id: string
  index: number
  langMode: string
  includeHint?: boolean
  challenges: [DubiasChallenge, DubiasChallenge, DubiasChallenge]
  createdAt: number
  engineRef?: string
  // Active composer draft for the next attempt on this same prompt
  rawReply: string
  draftLabel?: string
  manualMode: boolean
  manualParts: [string, string, string]
  editingAttemptId?: string | null
  error?: string
  // Multiple models / attempts checked against this exact same 3-prompt set
  attempts: RoundAttempt[]
  // Legacy v1 single-attempt fields (migrated into `attempts` on load)
  submittedParts?: [string, string, string]
  splitMethodLabel?: string
  submittedAt?: number
  analysis?: Analysis
  bankBuiltAt?: string
  bankModelCount?: number
}

export interface ChatSession {
  id: string
  name: string
  langMode: string
  createdAt: number
  updatedAt: number
  rounds: ChatRound[]
}

export interface AppSettings {
  theme: 'light' | 'dark'
  defaultLang: string
  strictMode: boolean
  includeNumberHint: boolean
}

export interface PersistedState {
  version: 1
  activeChatId: string | null
  chats: ChatSession[]
  settings: AppSettings
}

const STORAGE_KEY = 'dubias_checker_state_v1'
let memoryFallback: string | null = null

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  defaultLang: 'auto',
  strictMode: false,
  includeNumberHint: false,
}

function normalizeRound(raw: ChatRound): ChatRound {
  const manualParts: [string, string, string] = Array.isArray(raw.manualParts) && raw.manualParts.length === 3
    ? [String(raw.manualParts[0] || ''), String(raw.manualParts[1] || ''), String(raw.manualParts[2] || '')]
    : ['', '', '']

  if (Array.isArray(raw.attempts)) {
    return {
      ...raw,
      rawReply: typeof raw.rawReply === 'string' ? raw.rawReply : '',
      draftLabel: typeof raw.draftLabel === 'string' ? raw.draftLabel : '',
      manualMode: Boolean(raw.manualMode),
      manualParts,
      editingAttemptId: raw.editingAttemptId || null,
      attempts: raw.attempts.map((a, idx) => ({
        ...a,
        index: typeof a.index === 'number' ? a.index : idx + 1,
        manualParts: Array.isArray(a.manualParts) && a.manualParts.length === 3 ? a.manualParts : ['', '', ''],
        submittedParts: Array.isArray(a.submittedParts) && a.submittedParts.length === 3 ? a.submittedParts : ['', '', ''],
      })),
    }
  }

  // Migrate legacy single-attempt round into multi-attempt format
  const attempts: RoundAttempt[] = []
  if (raw.submittedAt || raw.analysis) {
    attempts.push({
      id: `${raw.id}-a1`,
      index: 1,
      rawReply: raw.rawReply || '',
      manualMode: Boolean(raw.manualMode),
      manualParts,
      submittedParts: Array.isArray(raw.submittedParts) && raw.submittedParts.length === 3 ? raw.submittedParts : ['', '', ''],
      splitMethodLabel: raw.splitMethodLabel || 'Авторазбиение',
      submittedAt: raw.submittedAt || raw.createdAt || Date.now(),
      analysis: raw.analysis,
      error: raw.error,
      bankBuiltAt: raw.bankBuiltAt,
      bankModelCount: raw.bankModelCount,
      engineRef: raw.engineRef,
    })
  }
  const migrated: ChatRound = {
    id: raw.id,
    index: raw.index,
    langMode: raw.langMode,
    includeHint: raw.includeHint,
    challenges: raw.challenges,
    createdAt: raw.createdAt,
    engineRef: raw.engineRef,
    rawReply: attempts.length ? '' : (raw.rawReply || ''),
    draftLabel: '',
    manualMode: attempts.length ? false : Boolean(raw.manualMode),
    manualParts: attempts.length ? ['', '', ''] : manualParts,
    editingAttemptId: null,
    attempts,
  }
  return migrated
}

export function loadState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) return normalizeState(JSON.parse(raw))
  } catch {
    if (memoryFallback) {
      try { return normalizeState(JSON.parse(memoryFallback)) } catch {}
    }
  }
  return { version: 1, activeChatId: null, chats: [], settings: { ...DEFAULT_SETTINGS } }
}

export function normalizeState(raw: unknown): PersistedState {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<PersistedState>
  const chats = Array.isArray(obj.chats)
    ? obj.chats
        .filter(c => c && typeof c.id === 'string' && Array.isArray(c.rounds))
        .map(c => ({ ...c, rounds: c.rounds.map(normalizeRound) }))
    : []
  const settings: AppSettings = { ...DEFAULT_SETTINGS, ...(obj.settings || {}) }
  const activeChatId = chats.some(c => c.id === obj.activeChatId) ? (obj.activeChatId ?? null) : (chats[0]?.id ?? null)
  return { version: 1, activeChatId, chats, settings }
}

export function saveState(state: PersistedState): void {
  const serialized = JSON.stringify(state)
  memoryFallback = serialized
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized)
  } catch {
    // Ignore quota / opaque-origin errors on strict file:// or sandboxed iframes
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to execCommand on file:// or sandboxed iframes
    }
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-9999px'
    ta.style.left = '-9999px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export function downloadFile(filename: string, content: string, mime = 'application/json;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function uid(prefix = 'id'): string {
  const rnd = Math.random().toString(36).slice(2, 9)
  return `${prefix}-${Date.now().toString(36)}-${rnd}`
}
