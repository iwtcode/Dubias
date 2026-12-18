import wasm from './rerank-wasm'

interface Kernel {
  memory: WebAssembly.Memory
  allocate: (words: number) => number
  adjust: () => number
}

let instance: Kernel | undefined
let compiling: Promise<boolean> | undefined
let wasmError: string | undefined

function decodeWasmBytes(): Uint8Array {
  const binary = atob(wasm)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function isRerankAvailable(): boolean {
  return Boolean(instance)
}

export function getRerankError(): string | undefined {
  return wasmError
}

/**
 * Compiles the Rust shortlist-rerank WASM asynchronously so browsers with a 4 KB
 * synchronous main-thread WebAssembly.Module limit (and file:// origins) succeed.
 * Never throws: if WebAssembly is blocked by Content-Security-Policy (no 'wasm-unsafe-eval'
 * / 'unsafe-eval') or unsupported, records the reason and returns `false` so callers can
 * cleanly use Dubias's official pure-JS calibrated base ranker (`calibration.tau`).
 */
export function initRerank(): Promise<boolean> {
  if (instance) return Promise.resolve(true)
  if (wasmError) return Promise.resolve(false)
  if (typeof WebAssembly === 'undefined' || typeof WebAssembly.instantiate !== 'function') {
    wasmError = 'WebAssembly не поддерживается браузером'
    return Promise.resolve(false)
  }
  if (!compiling) {
    compiling = Promise.resolve()
      .then(() => WebAssembly.instantiate(decodeWasmBytes()))
      .then((res) => {
        const inst = 'instance' in res ? res.instance : res
        instance = (inst as WebAssembly.Instance).exports as unknown as Kernel
        return true
      })
      .catch((err) => {
        wasmError = err instanceof Error ? err.message : String(err)
        instance = undefined
        return false
      })
  }
  return compiling
}

function kernel(): Kernel | null {
  if (instance) return instance
  if (wasmError) return null
  if (typeof WebAssembly === 'undefined') {
    wasmError = 'WebAssembly не поддерживается браузером'
    return null
  }
  try {
    const bytes = decodeWasmBytes()
    instance = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Kernel
    return instance
  } catch (err) {
    wasmError = err instanceof Error ? err.message : String(err)
    return null
  }
}

/** The same group layout is used in the detector and all four SDKs. */
export function packGroup(answers: number[][]) {
  return answers.flatMap(values => [values.length, ...values])
}

/** Only a complete triple can be compared on cross-answer features. */
export function rerank(scores: number[], answers: number[][], references: number[][]) {
  if (answers.length !== 3 || answers.some(x => x.length < 80)) return scores
  const api = kernel()
  if (!api) return scores
  const top = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]).slice(0, 4)
  const query = packGroup(answers)
  const size = 1 + top.reduce((n, i) => n + references[i].length, 0) + query.length
  const offset = api.allocate(size)
  const input = new Uint32Array(api.memory.buffer, offset, size)
  input[0] = top.length
  let pos = 1
  for (const i of top) {
    input.set(references[i], pos)
    pos += references[i].length
  }
  input.set(query, pos)
  const output = api.adjust()
  if (!output) throw new Error('Invalid reference groups for shortlist ranking.')
  const delta = new Float64Array(api.memory.buffer, output, top.length)
  const ranking = scores.slice()
  top.forEach((i, j) => { ranking[i] += delta[j] })
  if (!ranking.every(Number.isFinite)) throw new Error('Invalid shortlist ranking.')
  return ranking
}
