import type { Analysis } from './dubias/types'
import {
  getEngine,
  REPO_BRANCH,
  REPO_NAME,
  REPO_OWNER,
  syncLatestEngine,
  type DubiasEngine,
  type EngineSyncState,
} from './dubias-engine'
import {
  getEmbeddedMeta,
  hasEmbeddedDetector,
  loadLocalBankFiles,
  syncLatestBank,
  type LoadedBank,
  type LoadStatus,
} from './data-loader'
import { idbClearAll } from './idb'
import { buildManualSplit, minimumFor, splitAnswers, type SplitResult } from './splitter'
import {
  copyToClipboard,
  downloadFile,
  loadState,
  normalizeState,
  saveState,
  uid,
  type ChatRound,
  type ChatSession,
  type DubiasChallenge,
  type PersistedState,
  type RoundAttempt,
} from './storage'

// ─── Icons (inline SVGs, zero external dependencies) ─────────────────────────
const ICO = {
  fp: (s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/></svg>`,
  plus: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  copy: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  check: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
  refresh: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
  send: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 5 7 7-7 7"/></svg>`,
  edit: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`,
  trash: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
  close: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
  menu: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>`,
  sun: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`,
  moon: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
  sliders: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>`,
  db: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/></svg>`,
  download: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>`,
  alert: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>`,
  chevron: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
  split: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/><line x1="15" y1="4" x2="15" y2="20"/></svg>`,
  ext: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
}

const LANG_SHORT: Record<string, string> = {
  zh: 'ZH', en: 'EN', ja: 'JA', ko: 'KO', fr: 'FR',
  ru: 'RU', de: 'DE', es: 'ES', pt: 'PT', it: 'IT', vi: 'VI',
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatDateShort(isoOrMs: string | number): string {
  const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs)
  if (Number.isNaN(d.getTime())) return '—'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}.${mm}.${yyyy}`
}

function formatTimeRel(ms: number): string {
  const d = new Date(ms)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${dd}.${mm}`
}

function formatMB(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

function formatPct(prob: number | null | undefined): string {
  if (prob === null || prob === undefined || !Number.isFinite(prob)) return '—'
  const p = prob * 100
  if (p >= 99.95) return '>99.9%'
  if (p >= 10) return `${p.toFixed(1)}%`
  if (p >= 0.1) return `${p.toFixed(2)}%`
  return '<0.1%'
}

function formatScore(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) return '—'
  return `${score >= 0 ? '+' : ''}${score.toFixed(2)}`
}

function formatCombinedPrompt(challenges: [DubiasChallenge, DubiasChallenge, DubiasChallenge], includeHint = false): string {
  const body = `1. ${challenges[0].prompt}\n\n2. ${challenges[1].prompt}\n\n3. ${challenges[2].prompt}`
  if (!includeHint) return body
  return `Выполни три задания ниже по порядку. В ответе раздели результаты с помощью «1.», «2.» и «3.»:\n\n${body}`
}

function localizeAnalysis(a: Analysis): { label: string; reason: string; title: string; tone: 'ok' | 'warn' | 'err' } {
  if (a.decision === 'unscorable') {
    return {
      title: 'Недостаточно данных для оценки',
      label: 'Недостаточно ответов',
      reason: `Принято ${a.used_outputs} из 3 ответов. Для проверки нужна хотя бы одна валидная последовательность (или все 3 в строгом режиме).`,
      tone: 'err',
    }
  }
  if (a.decision === 'not_model') {
    return {
      title: 'Не похоже на ответ языковой модели',
      label: 'Отклонено фильтром',
      reason: 'Характер переходов между соседними числами не соответствует ответам LLM из эталонной базы (часто бывает при использовании Python/генератора случайных чисел, сортировки или копирования шаблона). Рейтинг не построен.',
      tone: 'err',
    }
  }
  if (a.decision === 'partial') {
    const n = a.used_outputs
    return {
      title: a.prediction_name || a.prediction,
      label: `Частичный рейтинг (${n}/3)`,
      reason: `Рейтинг рассчитан по ${n} ${n === 1 ? 'валидному ответу' : 'валидным ответам'} из 3. Для расчёта калиброванной вероятности нужны все 3 валидных ответа.`,
      tone: 'warn',
    }
  }
  if (a.probability_status === 'reference_calibrated') {
    return {
      title: a.prediction_name || a.prediction,
      label: 'Калиброванный рейтинг',
      reason: 'Вероятность — это относительная оценка внутри закрытой эталонной базы Dubias.',
      tone: 'ok',
    }
  }
  return {
    title: a.prediction_name || a.prediction,
    label: 'Некалиброванный рейтинг',
    reason: 'Параметры калибровки не совпадают с текущим детектором. Доступен только порядок кандидатов по баллу.',
    tone: 'warn',
  }
}

function previewNumbers(nums: number[]): string {
  if (!nums.length) return 'числа не найдены'
  if (nums.length <= 16) return nums.join(', ')
  return `${nums.slice(0, 12).join(', ')}, … , ${nums.slice(-4).join(', ')}`
}

// ─── Runtime State ───────────────────────────────────────────────────────────
const state: PersistedState = loadState()

let engineSync: EngineSyncState = { state: 'checking', label: 'Проверка GitHub…' }
let enginePromise: Promise<DubiasEngine> | null = null
let engineSyncedOnce = false

let bankStatus: LoadStatus = {
  state: 'checking',
  label: 'Ожидание кода…',
}
let loadedBank: LoadedBank | null = null
let bankPromise: Promise<LoadedBank | null> | null = null
let syncingAll = false

let sidebarOpen = false
let scoringRoundId: string | null = null
let activeModal:
  | null
  | { kind: 'rename-chat'; chatId: string; draftName: string }
  | { kind: 'settings'; modelSearch: string } = null

const expandedAllResults = new Set<string>()
const expandedUserReplies = new Set<string>()
const resultSearchMap = new Map<string, string>()

function getActiveChat(): ChatSession | null {
  if (!state.activeChatId) return null
  return state.chats.find(c => c.id === state.activeChatId) || null
}

function getLatestRound(chat: ChatSession): ChatRound | null {
  return chat.rounds.length ? chat.rounds[chat.rounds.length - 1] : null
}

function createRound(index: number, langMode: string, includeHint = false, engine: DubiasEngine = getEngine()): ChatRound {
  const raw = engine.generateChallenges(3, [], langMode) as DubiasChallenge[]
  const challenges: [DubiasChallenge, DubiasChallenge, DubiasChallenge] = [raw[0], raw[1], raw[2]]
  return {
    id: uid('rnd'),
    index,
    langMode,
    includeHint,
    challenges,
    createdAt: Date.now(),
    engineRef: engine.meta.ref,
    rawReply: '',
    draftLabel: '',
    manualMode: false,
    manualParts: ['', '', ''],
    editingAttemptId: null,
    attempts: [],
  }
}

function getLatestAttempt(chat: ChatSession): RoundAttempt | null {
  for (let i = chat.rounds.length - 1; i >= 0; i--) {
    const atts = chat.rounds[i].attempts
    if (atts.length) return atts[atts.length - 1]
  }
  return null
}

function getTotalAttempts(chat: ChatSession): number {
  return chat.rounds.reduce((sum, r) => sum + r.attempts.length, 0)
}

function findRoundAndAttempt(key: string): { round: ChatRound; attempt: RoundAttempt } | null {
  const chat = getActiveChat()
  if (!chat) return null
  const [rid, aid] = key.split(':')
  const round = chat.rounds.find(r => r.id === rid)
  if (!round) return null
  const attempt = round.attempts.find(a => a.id === aid)
  if (!attempt) return null
  return { round, attempt }
}

function buildLocalUnscorable(split: SplitResult, expected: [number, number, number]): Analysis {
  const diagnostics = [0, 1, 2].map((index) => {
    const b = split.blocks[index]
    const min = minimumFor(expected[index])
    return {
      index,
      parsed_numbers: b.count,
      minimum_numbers: min,
      accepted: b.count >= min,
      raw_out_of_range_count: b.outOfRange,
    }
  })
  const used = diagnostics.filter(d => d.accepted).length
  return {
    prediction: '',
    prediction_name: 'Недостаточно данных',
    family_prediction_name: '',
    probability: null,
    probability_status: 'unavailable',
    used_outputs: used,
    diagnostics,
    sequence: null,
    results: [],
    decision: 'unscorable',
    method: 'shared-detector-v2',
    model_version: { base_sha256: '' },
    evidence: {
      insufficient: true,
      label: 'Недостаточно ответов',
      reason: `Принято ${used} из 3 ответов.`,
      threshold: null,
      method: 'complete-three-answers',
    },
  } as unknown as Analysis
}

function getExpectedCounts(round: ChatRound): [number, number, number] {
  return [
    round.challenges[0].expected_count,
    round.challenges[1].expected_count,
    round.challenges[2].expected_count,
  ]
}

function getSplitForRound(round: ChatRound): SplitResult {
  const exp = getExpectedCounts(round)
  if (round.manualMode) return buildManualSplit(round.manualParts, exp)
  return splitAnswers(round.rawReply, exp)
}

function applyTheme(): void {
  document.documentElement.setAttribute('data-theme', state.settings.theme)
}

let toastTimer: number | null = null
function showToast(msg: string, tone: 'default' | 'ok' | 'err' = 'default'): void {
  const wrap = document.getElementById('toast-wrap')
  if (!wrap) return
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  wrap.innerHTML = ''
  const el = document.createElement('div')
  el.className = `toast ${tone === 'default' ? '' : tone}`
  el.textContent = msg
  wrap.appendChild(el)
  toastTimer = window.setTimeout(() => {
    el.remove()
    toastTimer = null
  }, tone === 'err' ? 3400 : 2200)
}

function updateWelcomeFoot(): void {
  const el = document.getElementById('welcome-foot')
  if (!el) return
  el.innerHTML = buildWelcomeFootHtml()
}

function setEngineSync(s: EngineSyncState): void {
  engineSync = s
  if (s.state === 'ready') engineSyncedOnce = true
  renderBankFooter()
  updateWelcomeFoot()
  if (activeModal?.kind === 'settings' && document.activeElement?.id !== 'settings-model-search') renderModal()
  updateComposerButton()
}

function setBankStatus(s: LoadStatus): void {
  bankStatus = s
  if (s.state === 'ready') loadedBank = s.data
  renderBankFooter()
  updateWelcomeFoot()
  if (activeModal?.kind === 'settings' && document.activeElement?.id !== 'settings-model-search') renderModal()
  updateComposerButton()
}

function runFullSync(opts: { force?: boolean; silent?: boolean } = {}): Promise<LoadedBank | null> {
  const { force = false, silent = true } = opts
  if (syncingAll && !force && bankPromise) return bankPromise.catch(() => loadedBank)
  syncingAll = true
  const prevEngineSha = getEngine().meta.fullSha

  const engP = syncLatestEngine(setEngineSync, force)
    .then(res => res)
  enginePromise = engP.then(r => r.engine)

  const fullP = engP.then(async ({ engine, updated: engineUpdated }) => {
    // Re-sync live split bar if user pasted text and upstream parseNumbers changed
    if (engine.meta.fullSha && engine.meta.fullSha !== prevEngineSha) {
      updateComposerLive()
    }
    const { data, updated: bankUpdated } = await syncLatestBank(engine, setBankStatus, force)
    engine.prepareRerank().catch(() => {})
    loadedBank = data

    if (!silent) {
      if (engineUpdated || bankUpdated) {
        flashUpdateButtons(force, 'Обновлено')
      } else if (engine.meta.verifiedOnline && data.verifiedOnline) {
        flashUpdateButtons(force, 'Актуально')
      } else {
        showToast('Нет сети — используется локальная копия', 'default')
      }
    }
    return data
  }).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err)
    if (!silent) showToast(msg, 'err')
    throw err
  }).finally(() => {
    syncingAll = false
    renderBankFooter()
  })

  bankPromise = fullP
  return fullP.catch(() => loadedBank)
}

async function ensureEngineSynced(): Promise<DubiasEngine> {
  if (enginePromise) {
    try { return await enginePromise } catch { return getEngine() }
  }
  if (!engineSyncedOnce) {
    runFullSync({ force: false, silent: true })
    if (enginePromise) {
      try { return await enginePromise } catch { return getEngine() }
    }
  }
  return getEngine()
}

async function ensureBankSynced(): Promise<LoadedBank> {
  if (bankPromise) {
    try {
      return await bankPromise
    } catch {
      if (loadedBank) return loadedBank
      bankPromise = null
    }
  }
  const engine = await ensureEngineSynced()
  const p = syncLatestBank(engine, setBankStatus, false).then(r => {
    loadedBank = r.data
    return r.data
  })
  bankPromise = p
  return p
}

async function handleUpdateAll(force = false): Promise<void> {
  if (force) {
    await idbClearAll()
    loadedBank = null
    bankPromise = null
    enginePromise = null
    engineSyncedOnce = false
  }
  await runFullSync({ force, silent: false })
}

// ─── Actions ─────────────────────────────────────────────────────────────────
function nextChatNumber(): number {
  let max = state.chats.length
  for (const c of state.chats) {
    const m = /^Проверка\s*#(\d+)$/i.exec(c.name.trim())
    if (m) max = Math.max(max, Number(m[1]))
  }
  return max + 1
}

function focusComposer(): void {
  const ta = document.getElementById('composer-input') as HTMLTextAreaElement | null
  if (ta && !ta.classList.contains('hidden')) {
    autoResize(ta)
    ta.focus({ preventScroll: true })
  }
}

function setSidebarOpen(open: boolean): void {
  sidebarOpen = open
  document.querySelector('.sidebar')?.classList.toggle('open', open)
  document.querySelector('.sidebar-backdrop')?.classList.toggle('open', open)
}

function createNewChat(): void {
  const langMode = state.settings.defaultLang || 'auto'
  const includeHint = Boolean(state.settings.includeNumberHint)
  const engine = getEngine()
  const now = Date.now()
  const chat: ChatSession = {
    id: uid('chat'),
    name: `Проверка #${nextChatNumber()}`,
    langMode,
    createdAt: now,
    updatedAt: now,
    rounds: [createRound(1, langMode, includeHint, engine)],
  }
  state.chats.unshift(chat)
  state.activeChatId = chat.id
  activeModal = null
  sidebarOpen = false
  saveState(state)
  render(false)
  scrollChatToBottom()
  focusComposer()
}

async function startNewRoundInActiveChat(): Promise<void> {
  const chat = getActiveChat()
  if (!chat) return
  const latest = getLatestRound(chat)
  if (latest && latest.attempts.length === 0) {
    await regenerateRound(latest.id)
    return
  }
  const engine = await ensureEngineSynced()
  const langMode = state.settings.defaultLang || chat.langMode || 'auto'
  const includeHint = Boolean(state.settings.includeNumberHint)
  chat.langMode = langMode
  const round = createRound(
    chat.rounds.length + 1,
    langMode,
    includeHint,
    engine
  )
  chat.rounds.push(round)
  chat.updatedAt = Date.now()
  saveState(state)
  render()
  scrollChatToBottom()
  focusComposer()
}

async function regenerateRound(roundId: string): Promise<void> {
  const chat = getActiveChat()
  if (!chat) return
  const round = chat.rounds.find(r => r.id === roundId)
  if (!round) return
  // If models were already checked against this prompt, keep history intact and start a new round
  if (round.attempts.length > 0) {
    await startNewRoundInActiveChat()
    return
  }
  const engine = await ensureEngineSynced()
  const langMode = state.settings.defaultLang || round.langMode || 'auto'
  round.langMode = langMode
  round.includeHint = Boolean(state.settings.includeNumberHint)
  chat.langMode = langMode
  const fresh = engine.generateChallenges(3, [], langMode) as DubiasChallenge[]
  round.challenges = [fresh[0], fresh[1], fresh[2]]
  round.createdAt = Date.now()
  round.engineRef = engine.meta.ref
  chat.updatedAt = Date.now()
  saveState(state)
  render()
  document.querySelectorAll<HTMLElement>(`[data-regen-round="${CSS.escape(roundId)}"]`)
    .forEach(btn => flashCopied(btn, 'Обновлено', 1200))
}

function editAttempt(key: string): void {
  const chat = getActiveChat()
  if (!chat) return
  const found = findRoundAndAttempt(key)
  if (!found) return
  const latest = getLatestRound(chat)
  if (!latest) return
  // If editing an attempt in the active latest round, edit in place; otherwise load into active composer
  if (found.round.id === latest.id) {
    latest.editingAttemptId = found.attempt.id
  } else {
    latest.editingAttemptId = null
  }
  latest.rawReply = found.attempt.rawReply || found.attempt.submittedParts.join('\n\n')
  latest.draftLabel = found.attempt.label || ''
  latest.manualMode = Boolean(found.attempt.manualMode)
  latest.manualParts = [...found.attempt.submittedParts] as [string, string, string]
  latest.error = undefined
  saveState(state)
  render()
  scrollChatToBottom()
  const ta = document.getElementById('composer-input') as HTMLTextAreaElement | null
  if (ta && !latest.manualMode) { autoResize(ta); ta.focus() }
}

function cancelEditAttempt(): void {
  const chat = getActiveChat()
  const round = chat ? getLatestRound(chat) : null
  if (!round) return
  round.editingAttemptId = null
  round.rawReply = ''
  round.draftLabel = ''
  round.manualMode = false
  round.manualParts = ['', '', '']
  round.error = undefined
  saveState(state)
  render()
}

function deleteAttempt(key: string): void {
  const chat = getActiveChat()
  if (!chat) return
  const found = findRoundAndAttempt(key)
  if (!found) return
  found.round.attempts = found.round.attempts.filter(a => a.id !== found.attempt.id)
  if (found.round.editingAttemptId === found.attempt.id) {
    found.round.editingAttemptId = null
  }
  chat.updatedAt = Date.now()
  saveState(state)
  render()
}

function hasComposerContent(round: ChatRound): boolean {
  if (round.manualMode) return round.manualParts.some(p => p.trim().length > 0)
  return round.rawReply.trim().length > 0
}

async function submitCurrentRound(): Promise<void> {
  const chat = getActiveChat()
  if (!chat) return
  const round = getLatestRound(chat)
  if (!round || scoringRoundId) return

  if (!hasComposerContent(round)) {
    showToast('Вставьте ответ модели в текстовое поле', 'err')
    return
  }

  scoringRoundId = round.id
  round.error = undefined
  updateComposerButton()

  try {
    const preSplit = getSplitForRound(round)
    const engine = preSplit.totalNumbers >= 30 ? await ensureEngineSynced() : getEngine()
    const freshSplit = getSplitForRound(round)
    const expected = getExpectedCounts(round)
    const outputs = [0, 1, 2].map(i => ({
      text: freshSplit.blocks[i].text,
      expected_count: expected[i],
    }))

    // Only attempt WASM reranker compilation when all 3 answers pass the minimum length threshold.
    // On strict CSP (no 'wasm-unsafe-eval'/'unsafe-eval'), prepareRerank() returns false without throwing.
    let wasmOk = engine.meta.wasmAvailable === true
    if (freshSplit.acceptedCount === 3) {
      try {
        wasmOk = await engine.prepareRerank()
      } catch {
        wasmOk = false
      }
    }

    let analysis: Analysis
    let data: LoadedBank | null = loadedBank
    const needsBank = freshSplit.acceptedCount >= (state.settings.strictMode ? 3 : 1)

    if (!data && needsBank) {
      data = await ensureBankSynced()
    }

    // Yield one frame so spinner paints cleanly before heavy math
    await new Promise<void>(r => setTimeout(r, 16))

    if (!needsBank && !data) {
      analysis = buildLocalUnscorable(freshSplit, expected)
    } else if (data) {
      analysis = engine.analyzeSharedOutputs(outputs, data.bank, data.detector, {
        allowPartial: !state.settings.strictMode,
      })
    } else {
      analysis = buildLocalUnscorable(freshSplit, expected)
    }

    const wasmDisabled = freshSplit.acceptedCount === 3 && Boolean(data?.detector?.rerank) && !wasmOk && engine.meta.wasmAvailable !== true
    const cleanLabel = (round.draftLabel || '').trim()
    const existingIdx = round.editingAttemptId
      ? round.attempts.findIndex(a => a.id === round.editingAttemptId)
      : -1

    const attempt: RoundAttempt = {
      id: existingIdx >= 0 ? round.attempts[existingIdx].id : uid('att'),
      index: existingIdx >= 0 ? round.attempts[existingIdx].index : round.attempts.length + 1,
      label: cleanLabel || undefined,
      rawReply: round.rawReply,
      manualMode: round.manualMode,
      manualParts: [...round.manualParts] as [string, string, string],
      submittedParts: [freshSplit.parts[0], freshSplit.parts[1], freshSplit.parts[2]],
      splitMethodLabel: freshSplit.methodLabel,
      submittedAt: Date.now(),
      analysis,
      bankBuiltAt: data?.builtAt,
      bankModelCount: data?.modelCount,
      engineRef: engine.meta.ref,
      wasmDisabled,
    }

    if (existingIdx >= 0) {
      round.attempts[existingIdx] = attempt
    } else {
      round.attempts.push(attempt)
    }

    // Immediately reset composer so the user can paste the next model's reply on the SAME prompt
    round.rawReply = ''
    round.draftLabel = ''
    round.manualMode = false
    round.manualParts = ['', '', '']
    round.editingAttemptId = null
    round.error = undefined
    chat.updatedAt = Date.now()
    saveState(state)
    render()
    scrollChatToBottom()
    if (activeModal?.kind === 'settings') renderModal()
    else focusComposer()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    round.error = msg
    showToast(`Ошибка проверки: ${msg}`, 'err')
    render()
  } finally {
    scoringRoundId = null
    updateComposerButton()
  }
}

function toggleManualMode(): void {
  const chat = getActiveChat()
  if (!chat) return
  const round = getLatestRound(chat)
  if (!round) return
  if (!round.manualMode) {
    const auto = splitAnswers(round.rawReply, getExpectedCounts(round))
    round.manualParts = [auto.parts[0], auto.parts[1], auto.parts[2]]
    round.manualMode = true
  } else {
    round.manualMode = false
  }
  saveState(state)
  render()
}

const flashStateMap = new WeakMap<HTMLElement, { html: string; timer: number }>()

function flashCopied(btn: HTMLElement | null, label = 'Скопировано', duration = 1500): void {
  if (!btn) return
  const prev = flashStateMap.get(btn)
  if (prev) window.clearTimeout(prev.timer)
  const inputs = Array.from(btn.querySelectorAll('input'))
  const orig = prev ? prev.html : btn.innerHTML
  btn.classList.add('btn-copied')
  btn.innerHTML = `${ICO.check} <span>${esc(label)}</span>`
  inputs.forEach(inp => btn.appendChild(inp))
  const timer = window.setTimeout(() => {
    btn.classList.remove('btn-copied')
    btn.innerHTML = orig
    flashStateMap.delete(btn)
  }, duration)
  flashStateMap.set(btn, { html: orig, timer })
}

function flashUpdateButtons(force: boolean, label: string): void {
  // Run after finally() finishes re-rendering sidebar footer / settings modal
  requestAnimationFrame(() => {
    const sel = force ? '[data-action="force-refresh"]' : '[data-action="update-bank"]'
    document.querySelectorAll<HTMLElement>(sel).forEach(btn => flashCopied(btn, label, 1800))
  })
}

function autoResize(ta: HTMLTextAreaElement): void {
  ta.style.height = 'auto'
  ta.style.height = `${Math.min(230, Math.max(74, ta.scrollHeight))}px`
}

function scrollChatToBottom(): void {
  requestAnimationFrame(() => {
    const sc = document.getElementById('chat-scroll')
    if (sc) sc.scrollTop = sc.scrollHeight
  })
}

// ─── Rendering ───────────────────────────────────────────────────────────────
function renderBankFooter(): void {
  const el = document.getElementById('sidebar-footer')
  if (!el) return
  const s = bankStatus
  const eng = getEngine()
  const em = eng.meta
  let dotCls = ''
  let title = ''
  let badge = ''
  let badgeCls = ''
  let sub = ''
  let progressHtml = ''
  let busy = false

  if (engineSync.state === 'checking') {
    dotCls = 'accent pulse'
    title = engineSync.label
    badge = 'sync'
    sub = `Автопроверка ${REPO_OWNER}/${REPO_NAME}`
    progressHtml = `<div class="progress-track"><div class="progress-fill" style="width:35%"></div></div>`
    busy = true
  } else if (s.state === 'checking') {
    dotCls = 'accent pulse'
    title = s.label
    badge = em.ref
    sub = em.verifiedOnline ? `Код актуален (${em.ref})` : `Код: локальная копия`
    progressHtml = `<div class="progress-track"><div class="progress-fill" style="width:55%"></div></div>`
    busy = true
  } else if (s.state === 'downloading') {
    dotCls = 'accent pulse'
    const pct = s.total > 0 ? Math.min(100, Math.round((s.loaded / s.total) * 100)) : 12
    title = s.total > 0 ? `Новая база ${pct}%` : 'Загрузка базы…'
    badge = em.ref
    sub = s.total > 0 ? `${s.source} · ${formatMB(s.loaded)} / ${formatMB(s.total)} МБ` : s.source
    progressHtml = `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>`
    busy = true
  } else if (s.state === 'decoding') {
    dotCls = 'accent pulse'
    title = s.label
    badge = em.ref
    sub = 'Декодирование zstd…'
    progressHtml = `<div class="progress-track"><div class="progress-fill" style="width:82%"></div></div>`
    busy = true
  } else if (s.state === 'ready') {
    const allOnline = em.verifiedOnline && s.data.verifiedOnline
    dotCls = allOnline ? 'ok' : 'warn'
    title = `Dubias · ${em.ref}`
    badge = allOnline ? 'актуален' : 'офлайн'
    badgeCls = allOnline ? 'ok' : 'warn'
    const srcLabel = em.source === 'github' ? 'GitHub' : em.source === 'jsdelivr' ? 'jsDelivr' : em.source === 'esm.sh' ? 'esm.sh' : em.source === 'cache' ? 'кэш' : 'встр.'
    sub = `${srcLabel} · ${s.data.modelCount} мод. · ${formatDateShort(s.data.builtAt)}`
  } else if (s.state === 'error') {
    dotCls = 'err'
    title = 'Нет базы моделей'
    badge = 'ошибка'
    badgeCls = 'err'
    sub = 'Проверьте сеть или укажите файл'
  } else {
    dotCls = 'warn'
    title = `Dubias · ${em.ref}`
    badge = 'ожидание'
    sub = 'Проверка при открытии…'
  }

  el.innerHTML = `
    <div class="bank-card">
      <div class="bank-row">
        <span class="status-dot ${dotCls}"></span>
        <span class="bank-row-text mono" style="font-size:11.8px;" title="${esc(title)}">${esc(title)}</span>
        ${badge ? `<span class="bank-badge ${badgeCls}">${esc(badge)}</span>` : ''}
      </div>
      <div class="bank-sub">${esc(sub)}</div>
      ${progressHtml}
      <div class="bank-actions">
        <button class="btn-ghost" data-action="update-bank" ${busy ? 'disabled' : ''} title="Проверить последнюю версию кода и базы">
          ${ICO.refresh} <span>Обновить</span>
        </button>
        <button class="btn-ghost" data-action="open-settings" title="Настройки, версия движка и база моделей">
          ${ICO.sliders} <span>Настройки</span>
        </button>
      </div>
    </div>
  `
}

function renderSidebar(): string {
  const listHtml = state.chats.length === 0
    ? `<div class="chat-list-empty">Пока нет проверок.<br>Нажмите «Новая проверка», чтобы создать чат и получить 3 промпта.</div>`
    : state.chats.map((chat) => {
        const active = chat.id === state.activeChatId
        const lastAtt = getLatestAttempt(chat)
        const totalAtt = getTotalAttempts(chat)
        let dot = 'warn'
        let meta = 'Ожидает ответ'
        if (lastAtt?.analysis) {
          const a = lastAtt.analysis
          if (a.decision === 'not_model') {
            dot = 'err'
            meta = 'Не похоже на LLM'
          } else if (a.decision === 'unscorable') {
            dot = 'err'
            meta = 'Недостаточно чисел'
          } else if (a.decision === 'partial') {
            dot = 'warn'
            meta = `${a.prediction_name || a.prediction} (${a.used_outputs}/3)`
          } else {
            dot = a.probability_status === 'reference_calibrated' ? 'ok' : 'warn'
            const pct = a.probability !== null && a.probability_status === 'reference_calibrated'
              ? ` · ${formatPct(a.probability)}`
              : ''
            meta = `${a.prediction_name || a.prediction}${pct}`
          }
          if (totalAtt > 1) meta += ` · ${totalAtt} пров.`
        }
        return `
          <div class="chat-item ${active ? 'active' : ''}" data-select-chat="${esc(chat.id)}" role="button" tabindex="0">
            <div class="chat-item-top">
              <span class="chat-item-name">${esc(chat.name)}</span>
              <span class="chat-item-time">${esc(formatTimeRel(chat.updatedAt))}</span>
            </div>
            <div class="chat-item-meta">
              <span class="status-dot ${dot}"></span>
              <span style="overflow:hidden;text-overflow:ellipsis;">${esc(meta)}</span>
            </div>
            <div class="chat-item-actions">
              <button class="icon-btn" data-rename-chat="${esc(chat.id)}" title="Переименовать">${ICO.edit}</button>
              <button class="icon-btn danger" data-delete-chat="${esc(chat.id)}" title="Удалить">${ICO.trash}</button>
            </div>
          </div>
        `
      }).join('')

  return `
    <div class="sidebar-backdrop ${sidebarOpen ? 'open' : ''}" data-action="close-sidebar"></div>
    <aside class="sidebar ${sidebarOpen ? 'open' : ''}">
      <div class="sidebar-top">
        <div class="brand-row">
          <div class="brand">
            <div class="brand-icon">${ICO.fp(17)}</div>
            <div>
              <div class="brand-title">Dubias</div>
              <span class="brand-sub">Отпечаток LLM · Ikaleio</span>
            </div>
          </div>
          <button class="icon-btn" data-action="toggle-theme" title="Переключить тему">
            ${state.settings.theme === 'dark' ? ICO.sun : ICO.moon}
          </button>
        </div>
        <button class="btn-primary w-full" data-action="new-chat" id="btn-new-chat">
          ${ICO.plus} <span>Новая проверка</span>
        </button>
      </div>
      <div class="sidebar-section-label">Проверки (${state.chats.length})</div>
      <div class="chat-list">${listHtml}</div>
      <div class="sidebar-footer" id="sidebar-footer"></div>
    </aside>
  `
}

function buildWelcomeFootHtml(): string {
  const eng = getEngine()
  const modelCount = loadedBank?.modelCount ?? getEmbeddedMeta()?.models.length ?? 83
  const builtAt = loadedBank?.builtAt ?? getEmbeddedMeta()?.built_at ?? ''
  const syncNote = engineSync.state === 'checking'
    ? 'синхронизация с GitHub…'
    : eng.meta.verifiedOnline
      ? `коммит <span class="mono">${esc(eng.meta.ref)}</span> (проверен онлайн)`
      : `локальная копия <span class="mono">${esc(eng.meta.ref)}</span> (офлайн)`
  return `Движок <a href="https://github.com/Ikaleio/dubias" target="_blank" rel="noopener">Ikaleio/dubias</a> (MIT) · ${syncNote} · ${modelCount} моделей${builtAt ? ` (${formatDateShort(builtAt)})` : ''} · автообновление при каждом открытии`
}

function renderWelcome(): string {
  return `
    <div class="welcome-wrap">
      <div class="welcome-card">
        <div class="welcome-emblem">${ICO.fp(28)}</div>
        <h1>Проверка модели по отпечатку</h1>
        <p>При каждом открытии подтягивает последнюю версию <strong>Ikaleio Dubias</strong> с GitHub и свежую базу моделей. Генерирует 3 промпта в одном сообщении, сам разбивает ответ и считает рейтинг.</p>
        <button class="btn-primary btn-lg" data-action="new-chat" id="btn-welcome-new">
          ${ICO.plus} <span>Начать новую проверку</span>
        </button>
        <div class="welcome-steps">
          <div class="step-tile">
            <span class="step-num mono">1</span>
            <strong>Создайте проверку</strong>
            <span>Чат открывается сразу — переименовать можно по клику</span>
          </div>
          <div class="step-tile">
            <span class="step-num mono">2</span>
            <strong>Скопируйте 3 промпта</strong>
            <span>Готовое сообщение «1. … 2. … 3. …» в один клик</span>
          </div>
          <div class="step-tile">
            <span class="step-num mono">3</span>
            <strong>Вставьте один ответ</strong>
            <span>Скрипт сам разделит его и выдаст рейтинг</span>
          </div>
        </div>
        <div class="welcome-foot" id="welcome-foot">${buildWelcomeFootHtml()}</div>
      </div>
    </div>
  `
}

function renderPromptMessage(round: ChatRound, isLatestRound: boolean): string {
  const combined = formatCombinedPrompt(round.challenges, Boolean(round.includeHint))
  const badges = round.challenges.map((c, i) =>
    `<span class="pill mono">${i + 1}: ${c.expected_count} · ${LANG_SHORT[c.lang] || c.lang.toUpperCase()}</span>`
  ).join('')
  const regenTitle = round.attempts.length > 0
    ? 'Сгенерировать 3 новых промпта (предыдущие проверки сохранятся выше)'
    : 'Сгенерировать новые 3 промпта'
  const actionButtons = `
    <div class="msg-card-actions">
      ${isLatestRound ? `<button class="btn-ghost btn-sm" data-regen-round="${esc(round.id)}" title="${esc(regenTitle)}">${ICO.refresh} <span>Другие</span></button>` : ''}
      <button class="btn-primary btn-sm" data-copy-combined="${esc(round.id)}">${ICO.copy} <span>Копировать всё</span></button>
    </div>
  `
  return `
    <div class="msg">
      <div class="avatar">${ICO.fp(16)}</div>
      <div class="msg-body">
        <div class="msg-card">
          <div class="msg-card-head">
            <div class="msg-card-title">
              <span>Промпты для проверки</span>
              ${badges}
            </div>
            ${actionButtons}
          </div>
          <pre class="prompt-box" data-prompt-text="${esc(round.id)}">${esc(combined)}</pre>
          <div class="prompt-foot">
            <div class="prompt-singles">
              <span class="prompt-hint" style="margin-right:2px;">По одному:</span>
              ${[0, 1, 2].map(i => `<button class="chip-copy" data-copy-single="${esc(round.id)}:${i}">${ICO.copy} ${i + 1}</button>`).join('')}
            </div>
            ${actionButtons}
          </div>
        </div>
      </div>
    </div>
  `
}

function attemptKey(round: ChatRound, attempt: RoundAttempt): string {
  return `${round.id}:${attempt.id}`
}

function attemptTitle(attempt: RoundAttempt, totalInRound: number): string {
  if (attempt.label) return `#${attempt.index} · ${attempt.label}`
  return totalInRound > 1 || attempt.index > 1 ? `Ответ #${attempt.index}` : 'Ваш ответ'
}

function renderUserReplyMessage(round: ChatRound, attempt: RoundAttempt): string {
  const key = attemptKey(round, attempt)
  const split = buildManualSplit(attempt.submittedParts || ['', '', ''], getExpectedCounts(round))
  const expanded = expandedUserReplies.has(attempt.id)
  const pills = split.blocks.map((b, i) => {
    const cls = b.accepted ? 'ok' : b.count > 0 ? 'warn' : 'err'
    return `<span class="pill mono ${cls}">${i + 1}: ${b.count}/${b.expected}${b.accepted ? ' ✓' : ''}</span>`
  }).join('')

  const previewHtml = expanded ? `
    <div class="user-preview-grid">
      ${split.blocks.map((b, i) => `
        <div class="user-preview-item">
          <header>
            <span>Ответ ${i + 1} (${b.count} из ${b.expected}, мин. ${b.minimum})</span>
            <span>${b.accepted ? 'принят' : 'недостаточно'}</span>
          </header>
          <code>${esc(previewNumbers(b.numbers))}</code>
        </div>
      `).join('')}
    </div>
  ` : ''

  return `
    <div class="msg msg-user">
      <div class="user-bubble">
        <div class="user-bubble-head">
          <span class="user-bubble-label">
            <span>${esc(attemptTitle(attempt, round.attempts.length))}</span>
            <span class="pill">${esc(attempt.splitMethodLabel || 'Авторазбиение')}</span>
          </span>
          <div style="display:flex;align-items:center;gap:4px;">
            <button class="btn-ghost btn-xs" data-toggle-reply="${esc(attempt.id)}">${expanded ? 'Скрыть' : 'Блоки'}</button>
            <button class="btn-ghost btn-xs" data-edit-attempt="${esc(key)}" title="Изменить ответ и перепроверить">${ICO.edit} <span>Изменить</span></button>
            <button class="icon-btn btn-xs danger" data-delete-attempt="${esc(key)}" title="Удалить этот ответ">${ICO.trash}</button>
          </div>
        </div>
        <div class="user-blocks-mini">${pills}</div>
        ${previewHtml}
      </div>
    </div>
  `
}

function renderResultMessage(round: ChatRound, attempt: RoundAttempt): string {
  const a = attempt.analysis!
  const key = attemptKey(round, attempt)
  const loc = localizeAnalysis(a)
  const isCalibrated = (!a.decision || a.decision === 'scored') && a.probability !== null && a.probability_status === 'reference_calibrated'
  const showAll = expandedAllResults.has(attempt.id)
  const search = (resultSearchMap.get(attempt.id) || '').trim().toLowerCase()
  const titleTag = attempt.label
    ? `<span class="pill accent">${esc(attempt.label)}</span>`
    : (round.attempts.length > 1 ? `<span class="pill mono">Ответ #${attempt.index}</span>` : '')

  const diagHtml = `
    <div class="diag-grid">
      ${a.diagnostics.map((d, i) => {
        const exp = round.challenges[i]?.expected_count || 300
        const extra = d.parsed_numbers > exp ? d.parsed_numbers - exp : 0
        const oor = (d as unknown as { raw_out_of_range_count?: number }).raw_out_of_range_count || 0
        const parts: string[] = [`мин. ${d.minimum_numbers}`]
        if (extra > 0) parts.push(`взято ${exp}`)
        if (oor > 0) parts.push(`вне 1–355: ${oor}`)
        return `
          <div class="diag-tile ${d.accepted ? 'ok' : 'bad'}">
            <div class="diag-tile-top">
              <span>Ответ ${i + 1}</span>
              <span>${d.accepted ? '✓ принят' : '✕ отклонён'}</span>
            </div>
            <div class="diag-tile-val">${d.parsed_numbers} <span style="font-weight:400;font-size:12px;color:var(--text-muted)">/ ${exp}</span></div>
            <div class="diag-tile-sub">${esc(parts.join(' · '))}</div>
          </div>
        `
      }).join('')}
    </div>
  `

  const seqHtml = a.sequence ? `
    <div class="seq-line mono">
      <span>Автокорреляция: ${a.sequence.autocorrelation.toFixed(3)}</span>
      <span>·</span>
      <span>Малые шаги (≤20): ${(a.sequence.small_step_share * 100).toFixed(1)}%</span>
      <span>·</span>
      <span>Форма: ${a.sequence.model_like ? 'похожа на LLM' : 'не похожа на LLM'}</span>
    </div>
  ` : ''

  if (a.decision === 'not_model' || a.decision === 'unscorable' || !a.results.length) {
    return `
      <div class="msg">
        <div class="avatar">${ICO.fp(16)}</div>
        <div class="msg-body">
          <div class="msg-card">
            <div class="callout ${loc.tone}">
              <div style="margin-top:2px;flex-shrink:0;">${ICO.alert}</div>
              <div>
                <h3 style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><span>${esc(loc.title)}</span>${titleTag}</h3>
                <p>${esc(loc.reason)}</p>
              </div>
            </div>
            <div class="result-section">
              <div class="result-section-head"><span>Диагностика 3 ответов</span></div>
              ${diagHtml}
              ${seqHtml}
            </div>
            <div class="prompt-foot">
              <span class="prompt-hint">Вставьте другой ответ в поле ниже — он проверится на этом же промпте.</span>
              <div class="msg-card-actions">
                <button class="btn-secondary btn-sm" data-edit-attempt="${esc(key)}">${ICO.edit} <span>Подправить ответ</span></button>
                <button class="btn-ghost btn-sm" data-action="new-round">${ICO.plus} <span>Новый промпт</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `
  }

  const top1 = a.results[0]
  const scores = a.results.map(r => r.score)
  const maxScore = Math.max(...scores)
  const minScore = Math.min(...scores)
  const scoreSpan = Math.max(maxScore - minScore, 1e-6)

  const filtered = a.results
    .map((r, idx) => ({ r, rank: idx + 1 }))
    .filter(({ r }) => !search || r.display_name.toLowerCase().includes(search) || r.model.toLowerCase().includes(search) || (r.family_name || '').toLowerCase().includes(search))
  const visible = showAll ? filtered : filtered.slice(0, 7)

  const candHtml = visible.map(({ r, rank }) => {
    const widthPct = isCalibrated && r.probability !== null
      ? Math.max(1.5, Math.min(100, r.probability * 100))
      : Math.max(4, Math.min(100, ((r.score - minScore) / scoreSpan) * 100))
    return `
      <div class="cand-row ${rank === 1 ? 'top1' : ''}">
        <span class="cand-rank">${rank}</span>
        <div class="cand-name-wrap">
          <span class="cand-name" title="${esc(r.model)}">${esc(r.display_name || r.model)}</span>
          ${r.family_name ? `<span class="fam-tag">${esc(r.family_name)}</span>` : ''}
        </div>
        <div class="cand-bar-wrap"><div class="cand-bar" style="width:${widthPct.toFixed(1)}%"></div></div>
        <span class="cand-pct">${isCalibrated ? formatPct(r.probability) : '—'}</span>
        <span class="cand-score" title="Балл ранжирования">${formatScore(r.score)}</span>
      </div>
    `
  }).join('')

  const heroBarPct = isCalibrated && a.probability !== null ? Math.max(2, a.probability * 100) : 100
  const wasmNote = attempt.wasmDisabled
    ? ` Без WASM-реранкера (ограничение CSP страницы) — использован официальный базовый калиброванный классификатор Dubias (tau).`
    : ''

  return `
    <div class="msg">
      <div class="avatar">${ICO.fp(16)}</div>
      <div class="msg-body">
        <div class="msg-card">
          <div class="result-hero">
            <div class="result-hero-left">
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                <span class="pill ${loc.tone}">${esc(loc.label)}</span>
                ${titleTag}
                ${attempt.wasmDisabled ? `<span class="pill warn" title="WebAssembly заблокирован политикой CSP; использован чистый JS-ранжировщик с калибровкой tau">без WASM (CSP)</span>` : ''}
              </div>
              <div class="result-model">
                <span>${esc(top1.display_name || top1.model)}</span>
                ${top1.family_name ? `<span class="fam-tag" style="font-size:12px;padding:2px 8px;">${esc(top1.family_name)}</span>` : ''}
              </div>
              <div class="result-sub tabular">
                Балл: <strong class="mono">${formatScore(top1.score)}</strong> ·
                Валидных ответов: <strong>${a.used_outputs}/3</strong> ·
                База: ${attempt.bankModelCount || a.results.length} моделей${attempt.bankBuiltAt ? ` (${formatDateShort(attempt.bankBuiltAt)})` : ''}
              </div>
            </div>
            <div class="result-hero-right">
              <div class="result-prob ${loc.tone}">${isCalibrated ? formatPct(a.probability) : formatScore(top1.score)}</div>
              <div class="result-prob-label">${isCalibrated ? 'вероятность в базе' : 'балл (без калибровки)'}</div>
            </div>
          </div>
          <div class="hero-bar"><div class="hero-bar-fill ${loc.tone === 'warn' ? 'warn' : ''}" style="width:${heroBarPct.toFixed(1)}%"></div></div>

          <div class="result-section">
            <div class="result-section-head">
              <span>Ближайшие кандидаты (${showAll ? filtered.length : Math.min(7, a.results.length)} из ${a.results.length})</span>
              <button class="btn-ghost btn-xs" data-toggle-all="${esc(attempt.id)}">
                ${showAll ? 'Свернуть до топ-7' : `Показать все ${a.results.length}`}
              </button>
            </div>
            ${showAll ? `<input class="input" style="padding:6px 10px;font-size:13px;" placeholder="Фильтр по названию или семейству…" data-result-search="${esc(attempt.id)}" value="${esc(search)}" />` : ''}
            <div class="cand-list" data-cand-list="${esc(attempt.id)}">${candHtml || '<div class="prompt-hint">Ничего не найдено</div>'}</div>
          </div>

          <div class="result-section">
            <div class="result-section-head"><span>Диагностика 3 ответов</span></div>
            ${diagHtml}
            ${seqHtml}
          </div>

          <div class="prompt-foot">
            <span class="prompt-hint">Метод: <span class="mono">${esc(a.method || 'shared-detector-v2')}</span>${attempt.wasmDisabled ? ' (JS)' : ''}${attempt.engineRef ? ` · код <span class="mono">${esc(attempt.engineRef)}</span>` : ''}</span>
            <div class="msg-card-actions">
              <button class="btn-secondary btn-sm" data-copy-result="${esc(key)}">${ICO.copy} <span>Копировать итог</span></button>
              <button class="btn-secondary btn-sm" data-export-result="${esc(key)}">${ICO.download} <span>JSON</span></button>
            </div>
          </div>
        </div>
        <div class="disclaimer-note">${esc(loc.reason)}${esc(wasmNote)}</div>
      </div>
    </div>
  `
}

function renderComparisonTable(round: ChatRound): string {
  if (round.attempts.length < 2) return ''
  const rows = round.attempts.map((att) => {
    const a = att.analysis
    let pred = '—'
    let pct = '—'
    let score = '—'
    let cls = ''
    if (a) {
      if (a.decision === 'unscorable') { pred = 'Недостаточно чисел'; cls = 'err' }
      else if (a.decision === 'not_model') { pred = 'Не похоже на LLM'; cls = 'err' }
      else if (a.results.length) {
        const top = a.results[0]
        pred = top.display_name || top.model
        const cal = (!a.decision || a.decision === 'scored') && a.probability !== null && a.probability_status === 'reference_calibrated'
        pct = cal ? formatPct(a.probability) : '—'
        score = formatScore(top.score)
        cls = a.decision === 'partial' ? 'warn' : 'ok'
      }
    }
    return `
      <tr>
        <td class="mono" style="color:var(--text-muted);width:32px;">#${att.index}</td>
        <td>${esc(att.label || `Ответ #${att.index}`)}</td>
        <td><span style="display:inline-flex;align-items:center;gap:6px;"><span class="status-dot ${cls}"></span><strong>${esc(pred)}</strong></span></td>
        <td class="num">${esc(pct)}</td>
        <td class="num">${esc(score)}</td>
        <td class="num">${a ? `${a.used_outputs}/3` : '—'}</td>
      </tr>
    `
  }).join('')
  return `
    <div class="cmp-card">
      <div class="cmp-head">
        <span>Сводка по этому промпту (${round.attempts.length})</span>
        <span style="font-weight:450;color:var(--text-muted);">один и тот же набор из 3 промптов</span>
      </div>
      <table class="cmp-table">
        <thead>
          <tr><th>#</th><th>Метка</th><th>Топ-модель</th><th class="num">Вер.</th><th class="num">Балл</th><th class="num">Отв.</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `
}

function renderSplitBarInner(split: SplitResult, manualMode: boolean): string {
  const pills = split.blocks.map((b, i) => {
    const cls = b.accepted ? 'ok' : b.count > 0 ? 'warn' : ''
    const mark = b.accepted ? ' ✓' : ''
    return `<span class="pill mono ${cls}" title="Ответ ${i + 1}: найдено ${b.count} чисел, минимум ${b.minimum}, ожидается ${b.expected}">${i + 1}: ${b.count}/${b.expected}${mark}</span>`
  }).join('')
  return `
    <div class="split-pills">${pills}</div>
    <div class="split-meta">
      <span>${esc(split.methodLabel)}</span>
      <button class="btn-ghost btn-xs" data-action="toggle-manual">
        ${ICO.split} <span>${manualMode ? 'Авторазбиение' : 'Исправить разбиение'}</span>
      </button>
    </div>
  `
}

function renderComposer(chat: ChatSession): string {
  const round = getLatestRound(chat)
  if (!round) return ''

  const split = getSplitForRound(round)
  const hasText = hasComposerContent(round) || round.manualMode
  const busy = scoringRoundId === round.id
  const canSubmit = !busy && hasComposerContent(round)
  const nextNum = round.attempts.length + 1
  const editing = round.editingAttemptId
    ? round.attempts.find(a => a.id === round.editingAttemptId) || null
    : null
  const isFollowUp = round.attempts.length > 0 && !editing
  const placeholder = editing
    ? `Редактирование ответа #${editing.index}…`
    : isFollowUp
      ? `Вставьте ответ следующей модели (#${nextNum}) на этот же промпт…`
      : 'Вставьте весь ответ модели сюда (1. … 2. … 3. …) — он автоматически разобьётся на 3 части…'

  const manualHtml = round.manualMode ? `
    <div class="manual-grid">
      ${[0, 1, 2].map(i => {
        const b = split.blocks[i]
        return `
          <div class="manual-slot">
            <label>
              <span>Ответ ${i + 1}</span>
              <span class="mono" id="manual-cnt-${i}">${b.count}/${b.expected}</span>
            </label>
            <textarea data-manual-idx="${i}" placeholder="Числа для ответа ${i + 1}…">${esc(round.manualParts[i])}</textarea>
          </div>
        `
      }).join('')}
    </div>
  ` : ''

  return `
    <div class="composer-dock">
      <div class="composer-box">
        ${editing ? `
          <div class="editing-banner">
            <span>Редактирование: ${esc(attemptTitle(editing, round.attempts.length))}</span>
            <button class="btn-ghost btn-xs" data-action="cancel-edit">Отмена</button>
          </div>
        ` : ''}
        <div class="composer-label-row">
          <span class="pill mono" style="flex-shrink:0;">${editing ? `#${editing.index}` : `#${nextNum}`}</span>
          <input
            id="composer-label"
            class="composer-label-input"
            type="text"
            maxlength="80"
            placeholder="Метка модели (необяз., напр. GPT-5)"
            value="${esc(round.draftLabel || '')}"
          />
          <button class="btn-ghost btn-xs" data-copy-combined="${esc(round.id)}" title="Скопировать текущий промпт">${ICO.copy} <span>Копировать промпт</span></button>
        </div>
        <div class="split-bar ${hasText ? '' : 'hidden'}" id="split-bar">
          ${renderSplitBarInner(split, round.manualMode)}
        </div>
        <div class="split-warning ${split.warning ? '' : 'hidden'}" id="split-warning">${esc(split.warning || '')}</div>
        ${round.error ? `<div class="split-warning" style="background:var(--err-bg);border-color:var(--err-border);color:var(--err);">${esc(round.error)}</div>` : ''}
        ${manualHtml}
        <textarea
          id="composer-input"
          class="composer-textarea ${round.manualMode ? 'hidden' : ''}"
          placeholder="${esc(placeholder)}"
        >${esc(round.rawReply)}</textarea>
        <div class="composer-foot">
          <div class="composer-foot-left">
            <span id="composer-status">${split.totalNumbers > 0 ? `Найдено чисел: ${split.totalNumbers} · готово ${split.acceptedCount}/3` : (hasComposerContent(round) ? 'Чисел 1–355 не найдено — всё равно можно запустить диагностику' : 'Enter — отправить · Shift+Enter — новая строка')}</span>
            <button class="btn-ghost btn-xs ${hasText ? '' : 'hidden'}" id="btn-clear-composer" data-action="clear-composer">Очистить</button>
          </div>
          <div class="composer-foot-right">
            ${round.attempts.length > 0 && !editing ? `<button class="btn-secondary" data-action="new-round" title="Создать новый набор из 3 промптов">${ICO.plus} <span>Новый промпт</span></button>` : ''}
            <button class="btn-primary btn-accent" id="btn-submit-round" data-action="submit-round" ${canSubmit ? '' : 'disabled'}>
              ${busy ? `<span class="spinner"></span> <span>Проверка…</span>` : `<span>${editing ? 'Перепроверить' : (isFollowUp ? `Проверить #${nextNum}` : 'Проверить ответ')}</span> ${ICO.send}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  `
}

function updateComposerLive(): void {
  const chat = getActiveChat()
  if (!chat) return
  const round = getLatestRound(chat)
  if (!round) return

  const split = getSplitForRound(round)
  const hasContent = hasComposerContent(round)
  const hasText = hasContent || round.manualMode

  const bar = document.getElementById('split-bar')
  if (bar) {
    bar.classList.toggle('hidden', !hasText)
    if (hasText) bar.innerHTML = renderSplitBarInner(split, round.manualMode)
  }
  const warn = document.getElementById('split-warning')
  if (warn) {
    warn.classList.toggle('hidden', !split.warning)
    warn.textContent = split.warning || ''
  }
  if (round.manualMode) {
    for (let i = 0; i < 3; i++) {
      const lbl = document.getElementById(`manual-cnt-${i}`)
      if (lbl) lbl.textContent = `${split.blocks[i].count}/${split.blocks[i].expected}`
    }
  }
  const status = document.getElementById('composer-status')
  if (status) {
    status.textContent = split.totalNumbers > 0
      ? `Найдено чисел: ${split.totalNumbers} · готово ${split.acceptedCount}/3`
      : hasContent
        ? 'Чисел 1–355 не найдено — всё равно можно запустить диагностику'
        : 'Enter — отправить · Shift+Enter — новая строка'
  }
  const clr = document.getElementById('btn-clear-composer')
  if (clr) clr.classList.toggle('hidden', !hasText)
  updateComposerButton()
}

function updateComposerButton(): void {
  const btn = document.getElementById('btn-submit-round') as HTMLButtonElement | null
  if (!btn) return
  const chat = getActiveChat()
  const round = chat ? getLatestRound(chat) : null
  if (!round) return
  const busy = scoringRoundId === round.id
  btn.disabled = busy || !hasComposerContent(round)
  if (busy) {
    const label = engineSync.state === 'checking'
      ? 'Синхронизация кода…'
      : bankStatus.state === 'checking'
        ? 'Проверка базы…'
        : bankStatus.state === 'downloading'
          ? 'Загрузка базы…'
          : bankStatus.state === 'decoding'
            ? 'Распаковка базы…'
            : 'Анализ…'
    btn.innerHTML = `<span class="spinner"></span> <span>${esc(label)}</span>`
  } else {
    const nextNum = round.attempts.length + 1
    const text = round.editingAttemptId
      ? 'Перепроверить'
      : (round.attempts.length > 0 ? `Проверить #${nextNum}` : 'Проверить ответ')
    btn.innerHTML = `<span>${esc(text)}</span> ${ICO.send}`
  }
}

function renderMain(): string {
  const chat = getActiveChat()
  const topbar = `
    <header class="topbar">
      <div class="topbar-left">
        <button class="icon-btn mobile-menu-btn" data-action="open-sidebar" title="Меню">${ICO.menu}</button>
        ${chat ? `
          <button class="chat-title-btn" data-rename-chat="${esc(chat.id)}" title="Нажмите, чтобы переименовать">
            <span>${esc(chat.name)}</span>
            <span class="edit-ico">${ICO.edit}</span>
          </button>
        ` : `<span style="font-weight:650;font-size:15px;">Dubias Checker</span>`}
      </div>
      <div class="topbar-right">
        ${chat ? `<button class="btn-secondary btn-sm" data-action="new-round" title="Создать новый набор промптов в этом чате">${ICO.plus} <span>Новый промпт</span></button>` : ''}
        <a class="btn-ghost btn-sm" href="https://lm.ikale.io" target="_blank" rel="noopener" title="Открыть официальный сайт Dubias">
          <span>lm.ikale.io</span> ${ICO.ext}
        </a>
      </div>
    </header>
  `

  if (!chat) {
    return `<main class="main">${topbar}${renderWelcome()}</main>`
  }

  const roundsHtml = chat.rounds.map((round, idx) => {
    const isLatestRound = idx === chat.rounds.length - 1
    const divider = chat.rounds.length > 1
      ? `<div class="round-divider">Набор промптов ${round.index} · ${formatTimeRel(round.createdAt)}${round.attempts.length ? ` · проверок: ${round.attempts.length}` : ''}</div>`
      : ''
    const attemptsHtml = round.attempts.map((att) => `
      ${renderUserReplyMessage(round, att)}
      ${att.analysis ? renderResultMessage(round, att) : ''}
    `).join('')
    return `
      ${divider}
      ${renderPromptMessage(round, isLatestRound)}
      ${attemptsHtml}
      ${renderComparisonTable(round)}
    `
  }).join('')

  return `
    <main class="main">
      ${topbar}
      <div class="chat-scroll" id="chat-scroll">
        <div class="chat-scroll-inner">
          <div class="chat-column">${roundsHtml}</div>
        </div>
        ${renderComposer(chat)}
      </div>
    </main>
  `
}

function renderModal(): void {
  const root = document.getElementById('modal-root')
  if (!root) return
  if (!activeModal) {
    root.innerHTML = ''
    return
  }
  const alreadyOpen = Boolean(root.querySelector('.modal-backdrop'))
  const bdCls = alreadyOpen ? 'modal-backdrop' : 'modal-backdrop animate-in'

  if (activeModal.kind === 'rename-chat') {
    root.innerHTML = `
      <div class="${bdCls}">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-head">
            <h2>Переименовать проверку</h2>
            <button class="icon-btn" data-action="close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="field">
              <label for="rename-chat-input">Новое название</label>
              <input id="rename-chat-input" class="input" type="text" maxlength="80" value="${esc(activeModal.draftName)}" autocomplete="off" />
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn-secondary" data-action="close-modal">Отмена</button>
            <button class="btn-primary" data-action="confirm-rename">Сохранить</button>
          </div>
        </div>
      </div>
    `
    return
  }

  if (activeModal.kind === 'settings') {
    const eng = getEngine()
    const em = eng.meta
    const models = loadedBank?.bank.models || getEmbeddedMeta()?.models || []
    const q = activeModal.modelSearch.trim().toLowerCase()
    const filteredModels = models.filter(m => !q || m.display_name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || (m.family_name || '').toLowerCase().includes(q))
    const builtAt = loadedBank?.builtAt || getEmbeddedMeta()?.built_at || '—'
    const sha = loadedBank?.sha256 || getEmbeddedMeta()?.files?.['shared_detector.bin']?.sha256 || '—'
    const schema = loadedBank?.detectorSchema || eng.dataConfig.detectorSchema
    const sourceText = loadedBank
      ? loadedBank.sourceDetail
      : hasEmbeddedDetector() ? 'Встроена в HTML (ожидает проверки)' : 'Не загружена'

    const engSrcText = em.source === 'github'
      ? `GitHub (${REPO_OWNER}/${REPO_NAME}@${REPO_BRANCH})`
      : em.source === 'jsdelivr'
        ? `jsDelivr CDN (${REPO_OWNER}/${REPO_NAME})`
        : em.source === 'esm.sh'
          ? `esm.sh HTTPS (${REPO_OWNER}/${REPO_NAME})`
          : em.source === 'cache'
            ? 'Кэш браузера (офлайн-копия)'
            : 'Встроенный резервный код'
    const wasmText = em.wasmAvailable === true
      ? 'активен'
      : em.wasmAvailable === false
        ? 'отключён (CSP / fallback JS tau)'
        : 'ленивая инициализация'
    const commitLink = em.fullSha
      ? `<a href="https://github.com/${REPO_OWNER}/${REPO_NAME}/commit/${esc(em.fullSha)}" target="_blank" rel="noopener" class="mono">${esc(em.ref)}</a>`
      : `<span class="mono">${esc(em.ref)}</span>`
    const isBusy = engineSync.state === 'checking' || bankStatus.state === 'checking' || bankStatus.state === 'downloading' || bankStatus.state === 'decoding'
    const langCount = em.languageCount || 11
    const defaultLang = state.settings.defaultLang || 'auto'

    root.innerHTML = `
      <div class="${bdCls}">
        <div class="modal wide" role="dialog" aria-modal="true">
          <div class="modal-head">
            <h2>Настройки</h2>
            <button class="icon-btn" data-action="close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="field">
              <label>Язык промптов</label>
              <div class="seg-group">
                ${(['auto', 'ru', 'en'] as const).map(code => `
                  <button type="button" class="seg-btn ${defaultLang === code ? 'active' : ''}" data-pick-lang="${code}">
                    ${code === 'auto' ? `Авто (${langCount} яз.)` : code === 'ru' ? 'Русский' : 'English'}
                  </button>
                `).join('')}
              </div>
            </div>

            <div class="field">
              <label>Параметры проверки</label>
              <label class="check-row">
                <input type="checkbox" id="opt-include-hint" ${state.settings.includeNumberHint ? 'checked' : ''} />
                <span>Добавить короткую просьбу пронумеровать ответы <span class="mono">1. / 2. / 3.</span> перед списком промптов</span>
              </label>
              <label class="check-row">
                <input type="checkbox" id="opt-strict" ${state.settings.strictMode ? 'checked' : ''} />
                <span><strong>Строгий режим (3/3):</strong> не показывать частичный рейтинг, если валидных ответов меньше трёх.</span>
              </label>
            </div>

            <div class="settings-box">
              <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-muted);display:flex;justify-content:space-between;align-items:center;">
                <span>Код движка (автообновление при открытии)</span>
                <span class="bank-badge ${em.verifiedOnline ? 'ok' : 'warn'}">${em.verifiedOnline ? 'проверен онлайн' : 'офлайн'}</span>
              </div>
              <div class="kv-row"><span>Источник кода</span><span>${esc(engSrcText)}</span></div>
              <div class="kv-row"><span>Коммит / ветка</span><span>${commitLink}${em.commitDate ? ` · ${esc(formatDateShort(em.commitDate))}` : ''}</span></div>
              ${em.commitMessage ? `<div class="kv-row"><span>Последнее изменение</span><span style="font-weight:400;max-width:340px;">${esc(em.commitMessage)}</span></div>` : ''}
              <div class="kv-row"><span>Модулей / языков</span><span class="mono">${em.filesLoaded} / ${em.languageCount}</span></div>
              <div class="kv-row"><span>WASM-реранкер</span><span>${esc(wasmText)}</span></div>
              <div class="kv-row"><span>Проверено</span><span class="mono">${esc(formatTimeRel(em.checkedAt))}</span></div>
              ${em.warning ? `<div class="field-hint" style="color:var(--warn);">Замечание: ${esc(em.warning)}</div>` : ''}
            </div>

            <div class="settings-box">
              <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-muted);display:flex;justify-content:space-between;align-items:center;">
                <span>База моделей и детектор</span>
                <span class="bank-badge ${loadedBank?.verifiedOnline ? 'ok' : 'warn'}">${loadedBank?.verifiedOnline ? 'актуальна' : loadedBank ? 'офлайн' : 'не загружена'}</span>
              </div>
              <div class="kv-row"><span>Источник базы</span><span>${esc(sourceText)}</span></div>
              <div class="kv-row"><span>Моделей / схема</span><span class="mono">${models.length || '—'} · ${esc(schema)}</span></div>
              <div class="kv-row"><span>Дата сборки</span><span class="mono">${esc(formatDateShort(builtAt))}</span></div>
              <div class="kv-row"><span>SHA-256 детектора</span><span class="mono">${esc(sha.slice(0, 16))}${sha.length > 16 ? '…' : ''}</span></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
                <button class="btn-primary btn-sm" data-action="update-bank" ${isBusy ? 'disabled' : ''}>${ICO.refresh} <span>Проверить обновления</span></button>
                <button class="btn-secondary btn-sm" data-action="force-refresh" ${isBusy ? 'disabled' : ''}><span>Сбросить кэш и скачать заново</span></button>
                <label class="btn-secondary btn-sm" style="cursor:pointer;">
                  ${ICO.db} <span>Локально</span>
                  <input type="file" id="local-bank-files" multiple accept=".json,.bin,.zst" class="hidden" />
                </label>
              </div>
            </div>

            <div class="field">
              <label id="settings-model-count">Модели в базе (${filteredModels.length} / ${models.length})</label>
              <input id="settings-model-search" class="input" style="padding:7px 10px;font-size:13px;" placeholder="Поиск модели…" value="${esc(activeModal.modelSearch)}" />
              <div class="model-list-box" id="settings-model-list">
                ${filteredModels.length ? filteredModels.map(m => `
                  <div class="model-list-item">
                    <span class="mono" style="font-size:12px;">${esc(m.display_name || m.id)}</span>
                    <span class="fam-tag">${esc(m.family_name || m.family)}</span>
                  </div>
                `).join('') : '<div class="chat-list-empty" style="padding:12px;">Список появится после загрузки базы</div>'}
              </div>
            </div>

            <div class="field">
              <label>История проверок</label>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn-secondary btn-sm" data-action="export-history">${ICO.download} <span>Экспорт чатов (JSON)</span></button>
                <label class="btn-secondary btn-sm" style="cursor:pointer;">
                  <span>Импорт чатов (JSON)</span>
                  <input type="file" id="import-history-file" accept=".json" class="hidden" />
                </label>
              </div>
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn-primary" data-action="close-modal">Готово</button>
          </div>
        </div>
      </div>
    `
  }
}

function render(preserveScroll = true): void {
  applyTheme()
  const app = document.getElementById('app')
  if (!app) return
  const prevScroll = preserveScroll ? (document.getElementById('chat-scroll')?.scrollTop ?? 0) : 0
  app.innerHTML = `${renderSidebar()}${renderMain()}`
  renderBankFooter()
  renderModal()
  if (preserveScroll && prevScroll > 0) {
    const sc = document.getElementById('chat-scroll')
    if (sc) sc.scrollTop = prevScroll
  }
  const ta = document.getElementById('composer-input') as HTMLTextAreaElement | null
  if (ta) autoResize(ta)
}

// ─── Event Delegation ────────────────────────────────────────────────────────
function bindEvents(): void {
  document.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement | null
    if (!target) return
    if (target.classList.contains('modal-backdrop')) {
      activeModal = null
      renderModal()
      return
    }

    const actionEl = target.closest<HTMLElement>('[data-action]')
    if (actionEl) {
      const act = actionEl.dataset.action
      if (act === 'new-chat') { createNewChat(); return }
      if (act === 'close-modal') { activeModal = null; renderModal(); return }
      if (act === 'open-sidebar') { setSidebarOpen(true); return }
      if (act === 'close-sidebar') { setSidebarOpen(false); return }
      if (act === 'toggle-theme') {
        state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark'
        saveState(state)
        applyTheme()
        actionEl.innerHTML = state.settings.theme === 'dark' ? ICO.sun : ICO.moon
        return
      }
      if (act === 'new-round') { await startNewRoundInActiveChat(); return }
      if (act === 'submit-round') { await submitCurrentRound(); return }
      if (act === 'toggle-manual') { toggleManualMode(); return }
      if (act === 'cancel-edit') { cancelEditAttempt(); return }
      if (act === 'clear-composer') {
        const chat = getActiveChat()
        const round = chat ? getLatestRound(chat) : null
        if (round) {
          round.rawReply = ''
          round.manualParts = ['', '', '']
          round.error = undefined
          saveState(state)
          const ta = document.getElementById('composer-input') as HTMLTextAreaElement | null
          if (ta) { ta.value = ''; autoResize(ta) }
          document.querySelectorAll<HTMLTextAreaElement>('[data-manual-idx]').forEach(el => { el.value = '' })
          updateComposerLive()
        }
        return
      }
      if (act === 'update-bank') { await handleUpdateAll(false); return }
      if (act === 'force-refresh') { await handleUpdateAll(true); return }
      if (act === 'open-settings') {
        activeModal = { kind: 'settings', modelSearch: '' }
        setSidebarOpen(false)
        renderModal()
        return
      }
      if (act === 'confirm-rename' && activeModal?.kind === 'rename-chat') {
        const inp = document.getElementById('rename-chat-input') as HTMLInputElement | null
        const val = (inp ? inp.value : activeModal.draftName).trim()
        const chat = state.chats.find(c => c.id === activeModal!.chatId)
        if (chat && val) {
          chat.name = val
          chat.updatedAt = Date.now()
          saveState(state)
        }
        activeModal = null
        render()
        return
      }
      if (act === 'export-history') {
        downloadFile(`dubias-history-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state, null, 2))
        flashCopied(actionEl, 'Сохранено')
        return
      }
    }

    const pickLang = target.closest<HTMLElement>('[data-pick-lang]')
    if (pickLang && activeModal?.kind === 'settings') {
      state.settings.defaultLang = pickLang.dataset.pickLang || 'auto'
      saveState(state)
      renderModal()
      return
    }

    const renEl = target.closest<HTMLElement>('[data-rename-chat]')
    if (renEl) {
      ev.stopPropagation()
      const id = renEl.dataset.renameChat!
      const chat = state.chats.find(c => c.id === id)
      if (chat) {
        activeModal = { kind: 'rename-chat', chatId: id, draftName: chat.name }
        renderModal()
        const inp = document.getElementById('rename-chat-input') as HTMLInputElement | null
        if (inp) { inp.focus(); inp.select() }
      }
      return
    }

    const delEl = target.closest<HTMLElement>('[data-delete-chat]')
    if (delEl) {
      ev.stopPropagation()
      const id = delEl.dataset.deleteChat!
      state.chats = state.chats.filter(c => c.id !== id)
      if (state.activeChatId === id) state.activeChatId = state.chats[0]?.id ?? null
      saveState(state)
      render()
      return
    }

    const selChat = target.closest<HTMLElement>('[data-select-chat]')
    if (selChat) {
      const nextId = selChat.dataset.selectChat!
      if (nextId === state.activeChatId) {
        setSidebarOpen(false)
        return
      }
      state.activeChatId = nextId
      sidebarOpen = false
      saveState(state)
      render()
      scrollChatToBottom()
      return
    }

    const regenEl = target.closest<HTMLElement>('[data-regen-round]')
    if (regenEl) { await regenerateRound(regenEl.dataset.regenRound!); return }

    const copyComb = target.closest<HTMLElement>('[data-copy-combined]')
    if (copyComb) {
      const chat = getActiveChat()
      const round = chat?.rounds.find(r => r.id === copyComb.dataset.copyCombined)
      if (round) {
        const text = formatCombinedPrompt(round.challenges, Boolean(round.includeHint))
        const ok = await copyToClipboard(text)
        if (ok) flashCopied(copyComb)
        else showToast('Не удалось скопировать — выделите текст вручную', 'err')
      }
      return
    }

    const copySingle = target.closest<HTMLElement>('[data-copy-single]')
    if (copySingle) {
      const [rid, idxStr] = (copySingle.dataset.copySingle || '').split(':')
      const idx = Number(idxStr)
      const chat = getActiveChat()
      const round = chat?.rounds.find(r => r.id === rid)
      if (round && round.challenges[idx]) {
        const ok = await copyToClipboard(round.challenges[idx].prompt)
        if (ok) flashCopied(copySingle, String(idx + 1))
        else showToast('Не удалось скопировать — выделите текст вручную', 'err')
      }
      return
    }

    const toggleReply = target.closest<HTMLElement>('[data-toggle-reply]')
    if (toggleReply) {
      const id = toggleReply.dataset.toggleReply!
      if (expandedUserReplies.has(id)) expandedUserReplies.delete(id)
      else expandedUserReplies.add(id)
      render()
      return
    }

    const editAtt = target.closest<HTMLElement>('[data-edit-attempt]')
    if (editAtt) { editAttempt(editAtt.dataset.editAttempt!); return }

    const delAtt = target.closest<HTMLElement>('[data-delete-attempt]')
    if (delAtt) { deleteAttempt(delAtt.dataset.deleteAttempt!); return }

    const toggleAll = target.closest<HTMLElement>('[data-toggle-all]')
    if (toggleAll) {
      const id = toggleAll.dataset.toggleAll!
      if (expandedAllResults.has(id)) expandedAllResults.delete(id)
      else expandedAllResults.add(id)
      render()
      return
    }

    const copyRes = target.closest<HTMLElement>('[data-copy-result]')
    if (copyRes) {
      const chat = getActiveChat()
      const found = findRoundAndAttempt(copyRes.dataset.copyResult || '')
      if (chat && found?.attempt.analysis) {
        const { round, attempt } = found
        const a = attempt.analysis!
        const tag = attempt.label ? ` · ${attempt.label}` : ` · ответ #${attempt.index}`
        const lines = [
          `Dubias — ${chat.name} (набор ${round.index}${tag})`,
          ...a.results.slice(0, 5).map((r, i) =>
            `${i + 1}. ${r.display_name || r.model}${r.probability !== null ? ` — ${formatPct(r.probability)}` : ''} (score ${formatScore(r.score)})`
          ),
          `Валидных ответов: ${a.used_outputs}/3${attempt.wasmDisabled ? ' | без WASM (CSP)' : ''} | База: ${attempt.bankModelCount || a.results.length} моделей (${attempt.bankBuiltAt ? formatDateShort(attempt.bankBuiltAt) : '—'})`,
        ]
        const ok = await copyToClipboard(lines.join('\n'))
        if (ok) flashCopied(copyRes, 'Скопировано')
      }
      return
    }

    const expRes = target.closest<HTMLElement>('[data-export-result]')
    if (expRes) {
      const chat = getActiveChat()
      const found = findRoundAndAttempt(expRes.dataset.exportResult || '')
      if (chat && found?.attempt.analysis) {
        const { round, attempt } = found
        const payload = {
          chat: chat.name,
          round: round.index,
          attempt: attempt.index,
          label: attempt.label || null,
          wasm_disabled: Boolean(attempt.wasmDisabled),
          checked_at: new Date(attempt.submittedAt).toISOString(),
          bank_built_at: attempt.bankBuiltAt || null,
          engine_ref: attempt.engineRef || round.engineRef || null,
          challenges: round.challenges.map(c => ({ id: c.id, lang: c.lang, expected_count: c.expected_count })),
          analysis: attempt.analysis,
        }
        const safe = chat.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'check'
        downloadFile(`dubias-${safe}-r${round.index}-a${attempt.index}.json`, JSON.stringify(payload, null, 2))
        flashCopied(expRes, 'Скачано')
      }
      return
    }
  })

  document.addEventListener('input', (ev) => {
    const target = ev.target as HTMLElement | null
    if (!target) return

    if (target.id === 'composer-label') {
      const inp = target as HTMLInputElement
      const chat = getActiveChat()
      const round = chat ? getLatestRound(chat) : null
      if (round) {
        round.draftLabel = inp.value
        saveState(state)
      }
      return
    }

    if (target.id === 'composer-input') {
      const ta = target as HTMLTextAreaElement
      autoResize(ta)
      const chat = getActiveChat()
      const round = chat ? getLatestRound(chat) : null
      if (round) {
        round.rawReply = ta.value
        round.error = undefined
        saveState(state)
        updateComposerLive()
      }
      return
    }

    if (target.matches('[data-manual-idx]')) {
      const ta = target as HTMLTextAreaElement
      const idx = Number(ta.dataset.manualIdx)
      const chat = getActiveChat()
      const round = chat ? getLatestRound(chat) : null
      if (round && idx >= 0 && idx <= 2) {
        round.manualParts[idx] = ta.value
        round.error = undefined
        saveState(state)
        updateComposerLive()
      }
      return
    }

    if (target.matches('[data-result-search]')) {
      const inp = target as HTMLInputElement
      const rid = inp.dataset.resultSearch!
      resultSearchMap.set(rid, inp.value)
      const pos = inp.selectionStart
      render()
      const next = document.querySelector<HTMLInputElement>(`[data-result-search="${CSS.escape(rid)}"]`)
      if (next && pos !== null) { next.focus(); next.setSelectionRange(pos, pos) }
      return
    }

    if (target.id === 'settings-model-search' && activeModal?.kind === 'settings') {
      const inp = target as HTMLInputElement
      activeModal.modelSearch = inp.value
      const models = loadedBank?.bank.models || getEmbeddedMeta()?.models || []
      const q = inp.value.trim().toLowerCase()
      const list = models.filter(m => !q || m.display_name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || (m.family_name || '').toLowerCase().includes(q))
      const cnt = document.getElementById('settings-model-count')
      if (cnt) cnt.textContent = `Модели в базе (${list.length} / ${models.length})`
      const box = document.getElementById('settings-model-list')
      if (box) {
        box.innerHTML = list.length ? list.map(m => `
          <div class="model-list-item">
            <span class="mono" style="font-size:12px;">${esc(m.display_name || m.id)}</span>
            <span class="fam-tag">${esc(m.family_name || m.family)}</span>
          </div>
        `).join('') : '<div class="chat-list-empty" style="padding:12px;">Ничего не найдено</div>'
      }
      return
    }
  })

  document.addEventListener('change', async (ev) => {
    const target = ev.target as HTMLInputElement | null
    if (!target) return

    if (target.id === 'opt-include-hint') {
      state.settings.includeNumberHint = target.checked
      const chat = getActiveChat()
      const latest = chat ? getLatestRound(chat) : null
      if (latest && latest.attempts.length === 0) {
        latest.includeHint = target.checked
      }
      saveState(state)
      render()
      return
    }
    if (target.id === 'opt-strict') {
      state.settings.strictMode = target.checked
      saveState(state)
      return
    }
    if (target.id === 'local-bank-files' && target.files?.length) {
      try {
        const data = await loadLocalBankFiles(target.files, setBankStatus)
        loadedBank = data
        bankPromise = Promise.resolve(data)
        requestAnimationFrame(() => {
          const lbl = document.querySelector<HTMLElement>('label:has(#local-bank-files)')
          if (lbl) flashCopied(lbl, 'Загружено', 1800)
        })
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'err')
      }
      target.value = ''
      return
    }
    if (target.id === 'import-history-file' && target.files?.[0]) {
      try {
        const txt = await target.files[0].text()
        const raw = JSON.parse(txt) as Partial<PersistedState>
        if (!Array.isArray(raw.chats)) throw new Error('Неверный формат файла истории')
        const normalized = normalizeState(raw)
        state.chats = normalized.chats
        state.activeChatId = normalized.activeChatId
        if (raw.settings) state.settings = { ...state.settings, ...raw.settings }
        saveState(state)
        activeModal = null
        render()
        showToast(`Импортировано проверок: ${state.chats.length}`, 'ok')
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'err')
      }
      target.value = ''
      return
    }
  })

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && activeModal) {
      activeModal = null
      renderModal()
      return
    }
    if (ev.key === 'Escape' && sidebarOpen) {
      setSidebarOpen(false)
      return
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault()
      createNewChat()
      return
    }
    if (ev.key === 'Enter' && activeModal?.kind === 'rename-chat') {
      const target = ev.target as HTMLElement | null
      if (target && target.id === 'rename-chat-input') {
        ev.preventDefault()
        const btn = document.querySelector<HTMLButtonElement>('[data-action="confirm-rename"]')
        btn?.click()
      }
      return
    }
    if (ev.key === 'Enter' && !ev.isComposing) {
      const target = ev.target as HTMLElement | null
      if (target && (target.id === 'composer-input' || target.id === 'composer-label' || target.matches('[data-manual-idx]'))) {
        if (ev.ctrlKey || ev.metaKey || (!ev.shiftKey && !ev.altKey)) {
          ev.preventDefault()
          const chat = getActiveChat()
          const round = chat ? getLatestRound(chat) : null
          if (round && hasComposerContent(round)) submitCurrentRound()
        }
      }
    }
  })
}

// ─── Boot ────────────────────────────────────────────────────────────────────
function boot(): void {
  render()
  bindEvents()
  // On EVERY open, check latest Ikaleio/dubias commit on GitHub + latest bundle.json on lm.ikale.io
  setTimeout(() => { runFullSync({ force: false, silent: true }).catch(() => {}) }, 10)
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot)
} else {
  boot()
}
