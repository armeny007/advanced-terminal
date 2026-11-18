// Персистентное хранилище состояния: JSON в userData, атомарная запись с дебаунсом.
import { app } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { dirname, join } from 'path'
import type { Store } from './contracts'
import type {
  AppState,
  ClaudeLaunchOptions,
  FolderInfo,
  ProjectConfig,
  Artifact,
  Question,
  TelegramSettings,
  MobileSettings,
  TermInfo
} from '../shared/types'
import { DEFAULT_CLAUDE_LAUNCH, DEFAULT_MOBILE, DEFAULT_TELEGRAM } from '../shared/types'
import { parseOptions } from './claude/questions'

/** сколько держим артефакты сессии, которая ни к одному терминалу не привязана */
const ARTIFACT_ORPHAN_TTL = 30 * 24 * 3600 * 1000

/** Персистируемая часть состояния (hooksInstalled не сохраняется) */
interface PersistedState {
  folders: FolderInfo[]
  terminals: TermInfo[]
  questions: Question[]
  artifacts: Artifact[]
  activeFolderId: string
  projectConfigs: Record<string, ProjectConfig>
  autoResumeSessions: boolean
  claudeLaunch: ClaudeLaunchOptions
  telegram: TelegramSettings
  mobile: MobileSettings
}

const SAVE_DEBOUNCE_MS = 300

/** Палитра акцентов для папок; новые папки берут следующий по кругу цвет */
export const FOLDER_COLORS = ['#89b4fa', '#a6e3a1', '#fab387', '#f38ba8', '#cba6f7', '#94e2d5', '#f9e2af']

/** Три категории по умолчанию при первом запуске */
function defaultState(): PersistedState {
  const seed: FolderInfo[] = [
    { id: randomUUID(), name: 'Рабочее', color: '#89b4fa', icon: '💼' },
    { id: randomUUID(), name: 'Проекты', color: '#a6e3a1', icon: '🚀' },
    { id: randomUUID(), name: 'Общие вопросы', color: '#cba6f7', icon: '💬' }
  ]
  return {
    folders: seed,
    terminals: [],
    questions: [],
    artifacts: [],
    activeFolderId: seed[0].id,
    projectConfigs: {},
    autoResumeSessions: false,
    claudeLaunch: { ...DEFAULT_CLAUDE_LAUNCH },
    telegram: { ...DEFAULT_TELEGRAM },
    mobile: { ...DEFAULT_MOBILE }
  }
}

function loadState(file: string): PersistedState {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<PersistedState>
    if (!Array.isArray(raw.folders) || raw.folders.length === 0 || !Array.isArray(raw.terminals)) {
      return defaultState()
    }
    const folders = raw.folders
    const activeFolderId = folders.some((p) => p.id === raw.activeFolderId)
      ? (raw.activeFolderId as string)
      : folders[0].id
    // pty-процессы не переживают перезапуск приложения; claudeSessionId сохраняем
    const terminals = raw.terminals.map((t) => ({ ...t, alive: false, status: 'none' as const }))
    return {
      folders,
      terminals,
      // варианты, сохранённые одной строкой через `|` (до поддержки этого разделителя), — разбиваем
      questions: (Array.isArray(raw.questions) ? raw.questions : []).map((q) => ({
        ...q,
        options: q.options.flatMap((o) => (o.label.includes('|') ? parseOptions(o.label) : [o]))
      })),
      // артефакты сессий, не открытых ни в одном терминале, — не вечно: сессию могли удалить
      artifacts: (Array.isArray(raw.artifacts) ? raw.artifacts : []).filter(
        (a) =>
          terminals.some((t) => t.claudeSessionId === a.sessionId) || Date.now() - a.createdAt < ARTIFACT_ORPHAN_TTL
      ),
      activeFolderId,
      projectConfigs: raw.projectConfigs && typeof raw.projectConfigs === 'object' ? raw.projectConfigs : {},
      autoResumeSessions: raw.autoResumeSessions === true,
      claudeLaunch: { ...DEFAULT_CLAUDE_LAUNCH, ...(raw.claudeLaunch ?? {}) },
      telegram: { ...DEFAULT_TELEGRAM, ...(raw.telegram ?? {}) },
      mobile: { ...DEFAULT_MOBILE, ...(raw.mobile ?? {}) }
    }
  } catch {
    return defaultState()
  }
}

export function createStore(): Store {
  const file = join(app.getPath('userData'), 'state.json')
  const persisted = loadState(file)

  const state: AppState = {
    folders: persisted.folders,
    terminals: persisted.terminals,
    questions: persisted.questions,
    artifacts: persisted.artifacts,
    activeFolderId: persisted.activeFolderId,
    hooksInstalled: false,
    detachedFolderIds: [],
    autoResumeSessions: persisted.autoResumeSessions,
    claudeLaunch: persisted.claudeLaunch,
    telegram: persisted.telegram,
    mobile: persisted.mobile
  }
  const projectConfigs = persisted.projectConfigs

  const listeners: Array<(s: AppState) => void> = []
  let saveTimer: NodeJS.Timeout | null = null

  function saveNow(): void {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    const data: PersistedState = {
      folders: state.folders,
      terminals: state.terminals,
      questions: state.questions,
      artifacts: state.artifacts,
      activeFolderId: state.activeFolderId,
      projectConfigs,
      autoResumeSessions: state.autoResumeSessions,
      claudeLaunch: state.claudeLaunch,
      telegram: state.telegram,
      mobile: state.mobile
    }
    try {
      mkdirSync(dirname(file), { recursive: true })
      const tmp = file + '.tmp'
      writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
      renameSync(tmp, file)
    } catch (err) {
      console.error('store: не удалось сохранить состояние', err)
    }
  }

  function scheduleSave(): void {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(saveNow, SAVE_DEBOUNCE_MS)
  }

  function emit(): void {
    for (const cb of listeners) cb(state)
  }

  /** мутация персистентных данных: уведомить подписчиков и запланировать запись */
  function commit(): void {
    emit()
    scheduleSave()
  }

  app.on('before-quit', () => {
    if (saveTimer) saveNow()
  })

  return {
    getState: () => state,

    addFolder: (p) => {
      state.folders.push(p)
      commit()
    },
    renameFolder: (id, name) => {
      const p = state.folders.find((x) => x.id === id)
      if (!p) return
      p.name = name
      commit()
    },
    updateFolder: (id, patch) => {
      const p = state.folders.find((x) => x.id === id)
      if (!p) return
      if (patch.name !== undefined) p.name = patch.name
      if (patch.color !== undefined) p.color = patch.color
      if (patch.icon !== undefined) p.icon = patch.icon
      commit()
    },
    deleteFolder: (id) => {
      if (state.folders.length <= 1) return // последнюю папку удалять нельзя
      const idx = state.folders.findIndex((p) => p.id === id)
      if (idx === -1) return
      state.folders.splice(idx, 1)
      const target = state.folders[0]
      for (const t of state.terminals) {
        if (t.folderId === id) t.folderId = target.id
      }
      if (state.activeFolderId === id) state.activeFolderId = target.id
      commit()
    },
    setActiveFolder: (id) => {
      if (!state.folders.some((p) => p.id === id)) return
      state.activeFolderId = id
      commit()
    },

    addTerminal: (t) => {
      state.terminals.push(t)
      commit()
    },
    updateTerminal: (id, patch) => {
      const t = state.terminals.find((x) => x.id === id)
      if (!t) return undefined
      Object.assign(t, patch)
      commit()
      return t
    },
    removeTerminal: (id) => {
      const idx = state.terminals.findIndex((t) => t.id === id)
      if (idx === -1) return
      state.terminals.splice(idx, 1)
      state.questions = state.questions.filter((q) => q.termId !== id)
      commit()
    },
    moveTerminal: (id, folderId, beforeId) => {
      const idx = state.terminals.findIndex((t) => t.id === id)
      if (idx === -1 || id === beforeId || !state.folders.some((f) => f.id === folderId)) return
      const [t] = state.terminals.splice(idx, 1)
      t.folderId = folderId
      const at = beforeId ? state.terminals.findIndex((x) => x.id === beforeId) : -1
      if (at === -1) state.terminals.push(t)
      else state.terminals.splice(at, 0, t)
      commit()
    },
    getTerminal: (id) => state.terminals.find((t) => t.id === id),
    findTerminalBySession: (sessionId) =>
      state.terminals.find((t) => t.claudeSessionId === sessionId),

    upsertQuestion: (q) => {
      const idx = state.questions.findIndex((x) => x.id === q.id)
      if (idx === -1) state.questions.push(q)
      else state.questions[idx] = q
      commit()
    },
    updateQuestion: (id, patch) => {
      const q = state.questions.find((x) => x.id === id)
      if (!q) return undefined
      Object.assign(q, patch)
      commit()
      return q
    },
    removeQuestion: (id) => {
      const idx = state.questions.findIndex((x) => x.id === id)
      if (idx === -1) return
      state.questions.splice(idx, 1)
      commit()
    },
    clearQuestions: (termId) => {
      if (!state.questions.some((q) => q.termId === termId)) return
      state.questions = state.questions.filter((q) => q.termId !== termId)
      commit()
    },

    upsertArtifact: (a) => {
      const idx = state.artifacts.findIndex((x) => x.id === a.id)
      if (idx === -1) state.artifacts.push(a)
      else state.artifacts[idx] = a
      commit()
    },
    removeArtifact: (id) => {
      const idx = state.artifacts.findIndex((x) => x.id === id)
      if (idx === -1) return
      state.artifacts.splice(idx, 1)
      commit()
    },

    setHooksInstalled: (v) => {
      state.hooksInstalled = v
      emit() // не персистится
    },
    setFolderDetached: (id, detached) => {
      const has = state.detachedFolderIds.includes(id)
      if (detached && !has) state.detachedFolderIds = [...state.detachedFolderIds, id]
      else if (!detached && has) state.detachedFolderIds = state.detachedFolderIds.filter((x) => x !== id)
      else return
      emit() // не персистится
    },
    setAutoResumeSessions: (v) => {
      if (state.autoResumeSessions === v) return
      state.autoResumeSessions = v
      commit()
    },
    setClaudeLaunch: (opts) => {
      state.claudeLaunch = opts
      commit()
    },
    setTelegram: (patch) => {
      state.telegram = { ...state.telegram, ...patch }
      commit()
    },
    setMobile: (patch) => {
      state.mobile = { ...state.mobile, ...patch }
      commit()
    },

    getProjectConfig: (projectPath) =>
      projectConfigs[projectPath] ?? { projectPath, setupScript: '' },
    setProjectConfig: (cfg) => {
      projectConfigs[cfg.projectPath] = cfg
      commit()
    },

    onChange: (cb) => {
      listeners.push(cb)
    }
  }
}
