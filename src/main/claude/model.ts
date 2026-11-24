// Модель сессии для сайдбара: хуки Claude Code о смене модели не сообщают,
// поэтому смотрим хвост транскрипта — последний ответ модели (message.model)
// или вывод /model «Set model to `Fable 5.1`», смотря что позже.
// /model хуков не шлёт, но сразу пишется в транскрипт — поэтому следим за его mtime.
import { stat } from 'fs/promises'
import type { Store } from '../contracts'
import { findSessionFile } from './usage'
import { readTail } from '../telegram/transcript'

interface Line {
  isSidechain?: boolean
  message?: { role?: string; model?: string; content?: unknown }
}

const files = new Map<string, string>() // sessionId → путь транскрипта
const seenMtime = new Map<string, number>() // termId → mtime транскрипта при последнем чтении
let polling = false

async function transcriptFile(sessionId: string): Promise<string | null> {
  const cached = files.get(sessionId)
  if (cached) return cached
  const file = await findSessionFile(sessionId)
  if (file) files.set(sessionId, file)
  return file
}

export async function sessionModel(sessionId: string): Promise<string | null> {
  const file = await transcriptFile(sessionId)
  if (!file) return null
  const { chunk } = await readTail(file)
  const lines = chunk.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"model"') && !lines[i].includes('Set model to')) continue
    let r: Line
    try {
      r = JSON.parse(lines[i]) as Line
    } catch {
      continue // первая строка хвоста могла быть разрезана
    }
    if (r.isSidechain || !r.message) continue
    const { role, model, content } = r.message
    if (role === 'assistant' && model && model !== '<synthetic>') return model
    if (role === 'user' && typeof content === 'string') {
      const m = /^<local-command-stdout>Set model to (?:\x1b\[[0-9;]*m)*`?([^`\n\x1b]+)/.exec(content.trim())
      if (m) return m[1].trim()
    }
  }
  return null
}

export async function refreshModel(store: Store, termId: string): Promise<void> {
  const sessionId = store.getTerminal(termId)?.claudeSessionId
  if (!sessionId) return
  const model = await sessionModel(sessionId).catch(() => null)
  if (model && model !== store.getTerminal(termId)?.model) store.updateTerminal(termId, { model })
}

/** Смена модели через /model: транскрипт простаивающей сессии изменился — перечитать модель.
 *  Во время хода не смотрим: там транскрипт меняется постоянно, а модель обновит Stop */
export function startModelWatch(store: Store): void {
  setInterval(() => {
    if (polling) return
    polling = true
    void pollModels(store).finally(() => (polling = false))
  }, 2000)
}

async function pollModels(store: Store): Promise<void> {
  for (const t of store.getState().terminals) {
    if (!t.claudeSessionId || t.status === 'none' || t.status === 'working') continue
    const file = await transcriptFile(t.claudeSessionId)
    if (!file) continue
    const mtime = await stat(file).then(
      (st) => st.mtimeMs,
      () => 0
    )
    if (!mtime || mtime === seenMtime.get(t.id)) continue
    const first = !seenMtime.has(t.id)
    seenMtime.set(t.id, mtime)
    if (!first) await refreshModel(store, t.id)
  }
}
