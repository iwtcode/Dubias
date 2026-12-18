import { getEngine } from './dubias-engine'

function parseNumbers(text: string): number[] {
  return getEngine().parseNumbers(text)
}

export interface SplitBlock {
  text: string
  numbers: number[]
  count: number
  expected: number
  minimum: number
  accepted: boolean
  outOfRange: number
  trimmedExtra: number
}

export interface SplitResult {
  parts: [string, string, string]
  blocks: [SplitBlock, SplitBlock, SplitBlock]
  method: 'empty' | 'manual' | 'numbered' | 'labeled' | 'codeblocks' | 'divider' | 'paragraphs' | 'lines' | 'runs' | 'slice' | 'single'
  methodLabel: string
  warning: string | null
  acceptedCount: number
  totalNumbers: number
}

export function minimumFor(expected: number): number {
  return Math.max(80, Math.ceil((expected || 0) * 0.55))
}

/**
 * If a model formatted a single block as a numbered vertical list ("1. 42\n2. 17\n3. 99..."),
 * strip the sequential line indices so they do not pollute the integer fingerprint.
 */
function stripSequentialItemIndices(raw: string): string {
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (lines.length < 40) return raw
  let matched = 0
  let sequential = 0
  let prevIdx = 0
  const values: string[] = []
  for (const line of lines) {
    const m = line.match(/^(\d{1,3})\s*[.):\-—–]\s+(-?\d+)\s*[,;]?$/)
    if (m) {
      matched++
      const idx = Number(m[1])
      if (idx === prevIdx + 1) sequential++
      prevIdx = idx
      values.push(m[2])
    }
  }
  if (matched >= lines.length * 0.85 && sequential >= lines.length * 0.65) {
    return values.join(', ')
  }
  return raw
}

/** Strip leading label/number marker (e.g. "1. ", "**2)** ", "### Ответ 3:\n") without touching "1, 42, 17". */
function stripLeadingMarker(text: string): string {
  let s = text.replace(/^\s+/, '')
  // Strip wrapping markdown code fence if the whole slice is fenced
  const fence = s.match(/^```[^\n]*\r?\n([\s\S]*?)\r?\n?```\s*$/)
  if (fence) s = fence[1].trim()

  // Strip optional leading markdown prefix + explicit label + index 1..3
  const labeled = s.match(
    /^(?:[>#*_`~\[\(\s]{0,8})(?:ответ|answer|response|reply|prompt|промпт|задание|задача|часть|part|блок|block|раунд|round|набор|set|серия|список|list|тест|test|вывод|output|вариант|запрос|вопрос|question|№|#)\s*[#№:.]?\s*[123]\s*(?:[.):：\]\-—–*]+|(?=\r?\n|$))\s*/iu
  )
  if (labeled) {
    s = s.slice(labeled[0].length)
    s = stripSequentialItemIndices(s)
  } else {
    // Convert vertical numbered list ("1. 42\n2. 17\n...") before stripping a bare "1." marker
    const unindexed = stripSequentialItemIndices(s)
    if (unindexed !== s) return unindexed.trim()
    // Strip standalone numbered marker "1.", "1)", "**1.**", "[1]", "1:", "1 -", "1 —", or "1\n" (NOT "1,")
    const num = s.match(
      /^(?:[>#*_`~\s]{0,6})(?:\[[123]\]|\([123]\)|[123](?=[*_`~\s]*(?:[.):：\]\-—–]|\r?\n|$)))[*_~\s]*(?:[.):：\]\-—–]+)?(?:`(?!``))?[*_~\s]*/u
    )
    if (num && !/^1\s*,/.test(s) && !/^[123]\s+\d{1,3}\s*[,;\s]/.test(s)) {
      s = s.slice(num[0].length)
    }
  }
  // Strip wrapping markdown code fence if revealed after removing leading marker (e.g. "1. ```json\n[...]\n```")
  const fenceAfter = s.match(/^```[^\n]*\r?\n([\s\S]*?)\r?\n?```\s*$/)
  if (fenceAfter) s = fenceAfter[1].trim()
  // If a remaining short markdown/header wrapper sits before numbers on the same line (e.g. "**42, 17**"), trim surrounding stars/brackets
  s = s.replace(/^\s*(?:\*{1,2}|_{1,2}|`)\s*(?=\d)/, '').replace(/(?<=\d)\s*(?:\*{1,2}|_{1,2}|`)\s*$/, '')
  return stripSequentialItemIndices(s.trim())
}

function countValid(text: string): number {
  return (parseNumbers(stripLeadingMarker(text)) as number[]).length
}

/** Extract all contiguous digit runs separated by letters (matching Dubias fingerprint-core.js logic). */
function extractLetterSeparatedRuns(text: string): string[] {
  const runs: number[][] = []
  let current: number[] = []
  let previousEnd = 0
  for (const match of text.matchAll(/\d+/g)) {
    const idx = match.index ?? 0
    const sep = text.slice(previousEnd, idx)
    const val = Number(match[0])
    if (current.length && /\p{L}/u.test(sep)) {
      runs.push(current)
      current = []
    }
    if (val >= 1 && val <= 355) current.push(val)
    previousEnd = idx + match[0].length
  }
  if (current.length) runs.push(current)
  return runs.map(r => r.join(', '))
}

interface MarkerHit {
  num: 1 | 2 | 3
  start: number
  isLabeled: boolean
}

function findLineMarkers(text: string): MarkerHit[] {
  const hits: MarkerHit[] = []
  const segments = text.split(/(\r?\n)/)
  let cursor = 0
  for (let i = 0; i < segments.length; i += 2) {
    const line = segments[i]
    const offset = cursor
    cursor += line.length + (segments[i + 1] ? segments[i + 1].length : 0)
    // Skip blank lines
    if (!line.trim()) continue

    // Case 1: explicit labeled header: "Ответ 1:", "### Answer 2", "**Промпт 3:**", "#1:", "№ 2"
    const lm = line.match(
      /^\s*(?:[>#*_`~\[\(\s]{0,8})(?:ответ|answer|response|reply|prompt|промпт|задание|задача|часть|part|блок|block|раунд|round|набор|set|серия|список|list|тест|test|вывод|output|запрос|вопрос|question|№|#)\s*[#№:.]?\s*([123])(?:\b|[^\d])/iu
    )
    if (lm) {
      hits.push({ num: Number(lm[1]) as 1 | 2 | 3, start: offset, isLabeled: true })
      continue
    }

    // Case 2: markdown heading with digit: "### 1", "## 2.", "**1.**", "**2)**", "[1]", "(1)", "1.", "1)", "1:", "1 - ", "1 — ", or bare "1" on its own line
    const nm = line.match(
      /^\s*(?:[>#*_`~\s]{0,6})(?:\[([123])\]|\(([123])\)|([123])(?:[*_`~]{0,2})(?:\s*[.):：]|\s+[\-—–]\s+|\s*$))/u
    )
    if (nm) {
      const n = Number(nm[1] || nm[2] || nm[3]) as 1 | 2 | 3
      // Skip items that belong to a vertical numbered list ("1. 42\n2. 17\n3. 99...")
      const singleValRe = /^\s*(\d{1,3})\s*[.):\-—–]\s+-?\d+\s*[,;]?\s*$/
      const curSingle = line.match(singleValRe)
      if (curSingle) {
        const nextLine = segments[i + 2] ?? ''
        const prevLine = segments[i - 2] ?? ''
        const nextM = nextLine.match(singleValRe)
        const prevM = prevLine.match(singleValRe)
        if ((nextM && Number(nextM[1]) === n + 1) || (prevM && Number(prevM[1]) === n - 1)) {
          continue
        }
      }
      hits.push({ num: n, start: offset, isLabeled: false })
    }
  }
  return hits
}

function tryMarkers(text: string, hits: MarkerHit[]): { parts: [string, string, string]; found: number } | null {
  if (!hits.length) return null
  // Search for best increasing sequence of markers (1 -> 2 -> 3) where each resulting block has >= 15 numbers
  const h1 = hits.filter(h => h.num === 1)
  const h2 = hits.filter(h => h.num === 2)
  const h3 = hits.filter(h => h.num === 3)

  const MIN_BLOCK = 15
  let bestTriple: { parts: [string, string, string]; score: number } | null = null

  for (const a of h1) {
    for (const b of h2) {
      if (b.start <= a.start) continue
      const s1 = text.slice(a.start, b.start)
      const c1 = countValid(s1)
      if (c1 < MIN_BLOCK) continue
      for (const c of h3) {
        if (c.start <= b.start) continue
        const s2 = text.slice(b.start, c.start)
        const c2 = countValid(s2)
        if (c2 < MIN_BLOCK) continue
        const s3 = text.slice(c.start)
        const c3 = countValid(s3)
        if (c3 < MIN_BLOCK) continue
        const labelBonus = (a.isLabeled ? 500 : 0) + (b.isLabeled ? 500 : 0) + (c.isLabeled ? 500 : 0)
        // Prefer 3 well-balanced blocks covering the most valid integers (capped near 350 so extra bloat doesn't skew)
        const score = labelBonus + Math.min(c1, 350) + Math.min(c2, 350) + Math.min(c3, 350)
        if (!bestTriple || score > bestTriple.score) {
          bestTriple = {
            parts: [stripLeadingMarker(s1), stripLeadingMarker(s2), stripLeadingMarker(s3)],
            score,
          }
        }
      }
    }
  }
  if (bestTriple) return { parts: bestTriple.parts, found: 3 }

  // Partial: try 2 markers (1->2, 1->3, or 2->3)
  const pairs: [MarkerHit[], MarkerHit[], 0 | 1 | 2, 0 | 1 | 2][] = [
    [h1, h2, 0, 1],
    [h1, h3, 0, 2],
    [h2, h3, 1, 2],
  ]
  let bestPair: { parts: [string, string, string]; score: number } | null = null
  for (const [ha, hb, ia, ib] of pairs) {
    for (const a of ha) {
      for (const b of hb) {
        if (b.start <= a.start) continue
        const s1 = text.slice(a.start, b.start)
        const s2 = text.slice(b.start)
        const c1 = countValid(s1)
        const c2 = countValid(s2)
        if (c1 < MIN_BLOCK || c2 < MIN_BLOCK) continue
        const score = (a.isLabeled ? 300 : 0) + (b.isLabeled ? 300 : 0) + Math.min(c1, 350) + Math.min(c2, 350)
        if (!bestPair || score > bestPair.score) {
          const parts: [string, string, string] = ['', '', '']
          parts[ia] = stripLeadingMarker(s1)
          parts[ib] = stripLeadingMarker(s2)
          bestPair = { parts, score }
        }
      }
    }
  }
  if (bestPair) return { parts: bestPair.parts, found: 2 }

  return null
}

function buildBlocks(parts: [string, string, string], expectedCounts: [number, number, number]): [SplitBlock, SplitBlock, SplitBlock] {
  return [0, 1, 2].map((i) => {
    const text = parts[i] || ''
    const expected = expectedCounts[i] || 300
    const minimum = minimumFor(expected)
    const numbers = parseNumbers(text) as number[]
    const rawNums = Array.from(text.matchAll(/-?\d+/g), m => Number(m[0]))
    const outOfRange = rawNums.filter(n => n < 1 || n > 355).length
    const count = numbers.length
    return {
      text,
      numbers,
      count,
      expected,
      minimum,
      accepted: count >= minimum,
      outOfRange,
      trimmedExtra: count > expected ? count - expected : 0,
    }
  }) as [SplitBlock, SplitBlock, SplitBlock]
}

export function buildManualSplit(
  parts: [string, string, string],
  expectedCounts: [number, number, number]
): SplitResult {
  const cleaned: [string, string, string] = [
    stripLeadingMarker(parts[0] || ''),
    stripLeadingMarker(parts[1] || ''),
    stripLeadingMarker(parts[2] || ''),
  ]
  const blocks = buildBlocks(cleaned, expectedCounts)
  return {
    parts: [parts[0] || '', parts[1] || '', parts[2] || ''],
    blocks,
    method: 'manual',
    methodLabel: 'Ручное разбиение',
    warning: null,
    acceptedCount: blocks.filter(b => b.accepted).length,
    totalNumbers: blocks.reduce((s, b) => s + b.count, 0),
  }
}

function pickTopThreeInOrder(chunks: string[], minNums = 15): string[] {
  const scored = chunks
    .map((chunk, idx) => ({ chunk: stripLeadingMarker(chunk), count: countValid(chunk), idx }))
    .filter(c => c.count >= minNums)
  if (scored.length <= 3) return scored.map(c => c.chunk)
  const top3 = scored.slice().sort((a, b) => b.count - a.count).slice(0, 3).sort((a, b) => a.idx - b.idx)
  return top3.map(c => c.chunk)
}

function toTriple(arr: string[]): [string, string, string] {
  return [arr[0] || '', arr[1] || '', arr[2] || '']
}

/**
 * Automatically splits a single pasted LLM reply into 3 Dubias answer blocks.
 * Preserves exact numbers and strips "1." / "2." / "3." markers so they never leak into the sequence.
 */
export function splitAnswers(
  rawText: string,
  expectedCounts: [number, number, number]
): SplitResult {
  const text = (rawText || '').trim()
  if (!text) {
    const empty: [string, string, string] = ['', '', '']
    return {
      parts: empty,
      blocks: buildBlocks(empty, expectedCounts),
      method: 'empty',
      methodLabel: 'Ожидание ответа',
      warning: null,
      acceptedCount: 0,
      totalNumbers: 0,
    }
  }

  let parts: [string, string, string] = ['', '', '']
  let method: SplitResult['method'] = 'single'
  let methodLabel = 'Один блок'
  let warning: string | null = null

  // 1. Explicit labeled headers ("Ответ 1:", "Answer 2:", "Промпт 3:")
  const allHits = findLineMarkers(text)
  const labeledHits = allHits.filter(h => h.isLabeled)
  const labeledRes = tryMarkers(text, labeledHits)
  const anyMarkerRes = tryMarkers(text, allHits)

  if (labeledRes && labeledRes.found === 3) {
    parts = labeledRes.parts
    method = 'labeled'
    methodLabel = 'По заголовкам (Ответ 1–3)'
  } else if (anyMarkerRes && anyMarkerRes.found === 3) {
    parts = anyMarkerRes.parts
    method = 'numbered'
    methodLabel = 'По нумерации (1. / 2. / 3.)'
  } else {
    // 2. Fenced code blocks (``` ... ```)
    const codeMatches = Array.from(text.matchAll(/```[^\n]*\r?\n([\s\S]*?)```/g), m => m[1])
    const codePicked = pickTopThreeInOrder(codeMatches, 20)
    if (codePicked.length === 3) {
      parts = toTriple(codePicked)
      method = 'codeblocks'
      methodLabel = 'По блокам кода (```)'
    } else {
      // 3. Horizontal rule dividers (---, ***, ___)
      const divChunks = text.split(/\r?\n\s*(?:[-*_]){3,}\s*\r?\n/)
      const divPicked = divChunks.length >= 2 ? pickTopThreeInOrder(divChunks, 20) : []
      if (divPicked.length === 3) {
        parts = toTriple(divPicked)
        method = 'divider'
        methodLabel = 'По разделителям (---)'
      } else {
        // 4. Blank-line separated paragraphs
        const paraChunks = text.split(/\r?\n[ \t]*\r?\n+/)
        const paraPicked = paraChunks.length >= 2 ? pickTopThreeInOrder(paraChunks, 20) : []
        if (paraPicked.length === 3) {
          parts = toTriple(paraPicked)
          method = 'paragraphs'
          methodLabel = 'По пустым строкам'
        } else {
          // 5. Individual non-empty lines with >= 20 valid numbers
          const lineChunks = text.split(/\r?\n/).filter(l => l.trim().length > 0)
          const linePicked = lineChunks.length >= 2 ? pickTopThreeInOrder(lineChunks, 20) : []
          if (linePicked.length === 3) {
            parts = toTriple(linePicked)
            method = 'lines'
            methodLabel = 'По строкам (3 строки)'
          } else {
            // 6. Prose-separated numeric runs (words between sequences)
            const runs = extractLetterSeparatedRuns(text)
            const runPicked = pickTopThreeInOrder(runs, 20)
            if (runPicked.length === 3) {
              parts = toTriple(runPicked)
              method = 'runs'
              methodLabel = 'По текстовым паузам'
            } else {
              // 7. Inline numbered markers without newline (e.g. "1. 42, 17 ... 2. 88, 19 ... 3. 12, 99 ...")
              const inlineHits: MarkerHit[] = []
              for (const im of text.matchAll(/(?:^|[\s;])([123])\.\s+(?=\d)/g)) {
                const start = (im.index ?? 0) + (im[0].startsWith(im[1]) ? 0 : 1)
                inlineHits.push({ num: Number(im[1]) as 1 | 2 | 3, start, isLabeled: false })
              }
              const inlineRes = tryMarkers(text, inlineHits)
              if (inlineRes && inlineRes.found === 3) {
                parts = inlineRes.parts
                method = 'numbered'
                methodLabel = 'По встроенной нумерации'
              } else {
                // 8. Best partial 2-block split (if model answered only 2 or 3rd is short)
                const partialCandidates: { arr: string[]; m: SplitResult['method']; label: string }[] = []
                if (labeledRes && labeledRes.found === 2) partialCandidates.push({ arr: labeledRes.parts, m: 'labeled', label: 'По заголовкам (2/3)' })
                if (anyMarkerRes && anyMarkerRes.found === 2) partialCandidates.push({ arr: anyMarkerRes.parts, m: 'numbered', label: 'По нумерации (2/3)' })
                if (codePicked.length === 2) partialCandidates.push({ arr: codePicked, m: 'codeblocks', label: 'По блокам кода (2/3)' })
                if (divPicked.length === 2) partialCandidates.push({ arr: divPicked, m: 'divider', label: 'По разделителям (2/3)' })
                if (paraPicked.length === 2) partialCandidates.push({ arr: paraPicked, m: 'paragraphs', label: 'По пустым строкам (2/3)' })
                if (linePicked.length === 2) partialCandidates.push({ arr: linePicked, m: 'lines', label: 'По строкам (2/3)' })
                if (runPicked.length === 2) partialCandidates.push({ arr: runPicked, m: 'runs', label: 'По текстовым паузам (2/3)' })

                if (partialCandidates.length > 0) {
                  const best = partialCandidates[0]
                  parts = best.arr.length === 3 ? (best.arr as [string, string, string]) : toTriple(best.arr)
                  method = best.m
                  methodLabel = best.label
                  warning = 'Найдено 2 из 3 блоков. Если в ответе есть все 3 — нажмите «Исправить разбиение» и разнесите их вручную.'
                } else {
                  // 9. Single giant continuous blob (~500+ numbers with no separator): slice by expected counts
                  const cleanedSingle = stripLeadingMarker(text)
                  const allNums = parseNumbers(cleanedSingle) as number[]
                  const [e1, e2, e3] = expectedCounts
                  if (allNums.length >= e1 + minimumFor(e2)) {
                    const p1 = allNums.slice(0, e1).join(', ')
                    const p2 = allNums.slice(e1, e1 + e2).join(', ')
                    const p3 = allNums.slice(e1 + e2, e1 + e2 + e3).join(', ')
                    parts = [p1, p2, p3]
                    method = 'slice'
                    methodLabel = 'Сплошной поток (по длинам)'
                    warning = `Не найдено разделителей: ${allNums.length} чисел подряд нарезаны по ожидаемым длинам (${e1} / ${e2} / ${e3}). Проверьте границы вручную при необходимости.`
                  } else {
                    // 10. Short/test inputs (e.g. "1\n2\n3", "1\n\n2\n\n3", "1. 10\n2. 20\n3. 30", "1.\n2.\n3.")
                    const nonEmptyLines = text.split(/\r?\n/).map(l => l.trim()).filter(l => /\d/.test(l))
                    const nonEmptyParas = paraChunks.map(p => p.trim()).filter(p => /\d/.test(p))
                    const isBareDigit = (s: string) => /^\d{1,3}$/.test(s)
                    if (nonEmptyParas.length >= 2 && nonEmptyParas.length <= 3) {
                      const cleanP = nonEmptyParas.map(p => (isBareDigit(p) ? p : stripLeadingMarker(p)))
                      parts = toTriple(cleanP)
                      method = 'paragraphs'
                      methodLabel = `Короткий ввод (${nonEmptyParas.length}/3)`
                    } else if (nonEmptyLines.length >= 2 && nonEmptyLines.length <= 3) {
                      const cleanL = nonEmptyLines.map(l => (isBareDigit(l) ? l : stripLeadingMarker(l)))
                      parts = toTriple(cleanL)
                      method = 'lines'
                      methodLabel = `Короткий ввод (${nonEmptyLines.length}/3)`
                    } else if (nonEmptyLines.length === 1 && isBareDigit(nonEmptyLines[0])) {
                      parts = [nonEmptyLines[0], '', '']
                      method = 'single'
                      methodLabel = 'Один блок (1/3)'
                    } else {
                      parts = [cleanedSingle, '', '']
                      method = 'single'
                      methodLabel = 'Один блок (1/3)'
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  const blocks = buildBlocks(parts, expectedCounts)
  return {
    parts,
    blocks,
    method,
    methodLabel,
    warning,
    acceptedCount: blocks.filter(b => b.accepted).length,
    totalNumbers: blocks.reduce((s, b) => s + b.count, 0),
  }
}
