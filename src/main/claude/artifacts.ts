// Артефакты сессий: итоговые отчёты и ссылки, зарегистрированные командой advterm-artifact
// (событие `artifact` через hook.sh). Список — в state, окно «Артефакты» и экран на телефоне.
import type { Artifact } from '../../shared/types'
import type { Store } from '../contracts'
import { b64 } from './questions'

/** не больше стольких на сессию — только итоговые результаты, не промежуточные файлы; старые выпадают */
export const ARTIFACTS_MAX = 10

/** событие `artifact` от advterm-artifact: {op: add|remove, id, title, url, path, note} (текст в base64).
 *  Артефакт принадлежит сессии Claude, открытой сейчас в терминале; без сессии — игнорируем */
export function handleArtifactEvent(store: Store, termId: string, payload: Record<string, unknown>): void {
  const key = typeof payload.id === 'string' ? payload.id : ''
  const sessionId = store.getTerminal(termId)?.claudeSessionId
  if (!key || !sessionId) return
  const id = `${sessionId}:${key}`
  if (payload.op === 'remove') {
    store.removeArtifact(id)
    return
  }
  if (payload.op !== 'add') return
  const title = b64(payload.title)
  const url = b64(payload.url)
  const path = b64(payload.path)
  const note = b64(payload.note)
  if (!title || (!url && !path)) return
  const prev = store.getState().artifacts.find((a) => a.id === id)
  const a: Artifact = { id, sessionId, title, createdAt: prev?.createdAt ?? Date.now() }
  if (url) a.url = url
  else a.path = path
  if (note) a.note = note
  store.upsertArtifact(a)
  const mine = store
    .getState()
    .artifacts.filter((x) => x.sessionId === sessionId)
    .sort((x, y) => x.createdAt - y.createdAt)
  for (const old of mine.slice(0, Math.max(0, mine.length - ARTIFACTS_MAX))) store.removeArtifact(old.id)
}
