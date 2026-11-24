// ============================================================
// ЕДИНЫЙ КОНТРАКТ приложения: типы и IPC-каналы.
// Этот файл — источник истины для main, preload и renderer.
// Менять только согласованно со всеми модулями.
// ============================================================

/** Статус Claude Code в терминале (определяется через hooks) */
export type ClaudeStatus =
  | 'none' // Claude не запущен
  | 'working' // выполняет задачу
  | 'needs_input' // ждёт ввода пользователя
  | 'permission' // ждёт подтверждения разрешения
  | 'idle' // сессия активна, Claude закончил ход и ждёт команду

export interface FolderInfo {
  id: string
  name: string
  /** цвет-акцент вкладки (hex); если не задан — нейтральный */
  color?: string
  /** эмодзи-иконка вкладки */
  icon?: string
}

/** Изменяемые поля папки (для updateFolder) */
export type FolderPatch = Partial<Pick<FolderInfo, 'name' | 'color' | 'icon'>>

/** Привязка терминала к git worktree (V2) */
export interface WorktreeBinding {
  /** путь к основному репозиторию */
  projectPath: string
  worktreePath: string
  branch: string
}

export interface TermInfo {
  id: string
  folderId: string
  name: string
  cwd: string
  claudeSessionId: string | null
  status: ClaudeStatus
  worktree: WorktreeBinding | null
  createdAt: number
  /** жив ли pty-процесс (false после exit до перезапуска) */
  alive: boolean
  /** убран в «Архив» вкладки (скрыт из плитки, shell продолжает жить) */
  archived?: boolean
  /** удалённый хост (алиас/user@host из ~/.ssh/config): shell запускается через ssh; null/нет — локально */
  sshHost?: string | null
  /** модель сессии: id последнего ответа или название, выбранное через /model; нет — неизвестна */
  model?: string | null
}

/** Вариант ответа на вопрос (у вопросов инструмента AskUserQuestion — из самого инструмента) */
export interface QuestionOption {
  label: string
  description?: string
}

/**
 * Вопрос сессии Claude владельцу. Источник: команда advterm-ask из сессии (cli)
 * или перехваченный хук инструмента AskUserQuestion (tool).
 */
export interface Question {
  /** cli: `<termId>:<id из advterm-ask>`; tool: `<tool_use_id>:<индекс вопроса>` */
  id: string
  termId: string
  source: 'cli' | 'tool'
  title: string
  /** подробное объяснение (markdown как текст); в UI свёрнуто */
  detail: string
  options: QuestionOption[]
  /** deferred — отложен владельцем, в списке уходит в конец */
  state: 'open' | 'deferred'
  createdAt: number
  /** tool: порядок вопросов в одном вызове инструмента — отвечать нужно по порядку */
  tool?: { toolUseId: string; index: number; count: number; multiSelect: boolean }
}

/** Ответ владельца на вопрос из панели «Вопросы» */
export type QuestionAnswer =
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'defer' }
  | { kind: 'explain' }
  | { kind: 'text'; text: string }
  | { kind: 'option'; index: number }

/**
 * Артефакт сессии — итоговый результат работы (отчёт, ссылка), зарегистрированный командой advterm-artifact.
 * Принадлежит сессии Claude: виден у терминала, в котором эта сессия сейчас открыта; возобновил сессию —
 * список вернулся. Артефакты сессий, не привязанных ни к одному терминалу, хранятся ARTIFACT_ORPHAN_TTL
 */
export interface Artifact {
  /** `<sessionId>:<id из advterm-artifact>` */
  id: string
  sessionId: string
  title: string
  /** ссылка (http/https) или путь к файлу — одно из двух */
  url?: string
  path?: string
  note?: string
  createdAt: number
}

export interface AppState {
  folders: FolderInfo[]
  terminals: TermInfo[]
  /** открытые вопросы сессий владельцу (панель «Вопросы») */
  questions: Question[]
  /** артефакты сессий (окно «Артефакты»), не больше ARTIFACTS_MAX на сессию */
  artifacts: Artifact[]
  activeFolderId: string
  /** установлены ли hooks Claude Code (проверяется при старте) */
  hooksInstalled: boolean
  /** id папок, вынесенных в отдельные окна (не персистится) */
  detachedFolderIds: string[]
  /** автоматически возобновлять привязанные Claude-сессии при запуске */
  autoResumeSessions: boolean
  /** параметры по умолчанию для новой сессии Claude */
  claudeLaunch: ClaudeLaunchOptions
  /** настройки Telegram-бота (токен хранится отдельно, зашифрованно) */
  telegram: TelegramSettings
  /** мобильное приложение через релей (секрет сопряжения хранится отдельно, зашифрованно) */
  mobile: MobileSettings
}

/** Метаданные прошлой сессии из ~/.claude/projects/<dir>/<uuid>.jsonl */
export interface ClaudeSessionMeta {
  sessionId: string
  projectPath: string
  /** первое пользовательское сообщение — превью */
  firstMessage: string
  messageCount: number
  /** mtime файла, ms epoch */
  updatedAt: number
  gitBranch?: string
}

export interface ModelUsage {
  inputTokens: number
  outputTokens: number
  cacheCreationTokens: number
  cacheReadTokens: number
  costUsd: number
  /** true, если модели не было в таблице цен и стоимость посчитана приблизительно */
  costIsEstimate: boolean
}

export interface UsageStats extends ModelUsage {
  byModel: Record<string, ModelUsage>
}

export interface WorktreeInfo {
  path: string
  branch: string
  head: string
}

export interface ProjectConfig {
  projectPath: string
  /** shell-скрипт, выполняемый в новом worktree после создания (установка зависимостей и т.п.) */
  setupScript: string
}

export type RunClaudeMode = 'new' | 'resume' | 'continue'

/** Параметры запуска новой сессии Claude Code (окошко выбора флагов) */
export interface ClaudeLaunchOptions {
  chrome: boolean // --chrome
  autoMode: boolean // --enable-auto-mode
  skipPermissions: boolean // --dangerously-skip-permissions
  verbose: boolean // --verbose
  model: string // '' = по умолчанию, иначе opus/sonnet/haiku
  custom: string // произвольные доп. аргументы
}

export const DEFAULT_CLAUDE_LAUNCH: ClaudeLaunchOptions = {
  chrome: true,
  autoMode: true,
  skipPermissions: true,
  verbose: false,
  model: '',
  custom: ''
}

/** Персистентные настройки Telegram-бота (без токена — токен хранится зашифрованно отдельно) */
export interface TelegramSettings {
  /** включён ли бот */
  enabled: boolean
  /** chat id спаренных аккаунтов, которым разрешено управление */
  allowedChatIds: number[]
  /** супергруппа с топиками (тема = вкладка); null — режим топиков выключен */
  groupChatId: number | null
  /** folderId -> message_thread_id топика в супергруппе */
  folderTopics: Record<string, number>
  /** показывать кнопку «хвост вывода» */
  showOutputTail: boolean
}

export const DEFAULT_TELEGRAM: TelegramSettings = {
  enabled: false,
  allowedChatIds: [],
  groupChatId: null,
  folderTopics: {},
  showOutputTail: true
}

/** Персистентные настройки мобильного приложения (без секрета сопряжения) */
export interface MobileSettings {
  enabled: boolean
  /** адрес релея, ws:// или wss:// */
  relayUrl: string
}

export const DEFAULT_MOBILE: MobileSettings = {
  enabled: false,
  relayUrl: 'ws://109.75.36.150:8787'
}

/** Рантайм-состояние связи с телефоном для UI настроек (main -> renderer) */
export interface MobileRuntimeState {
  enabled: boolean
  relayUrl: string
  /** есть ли секрет сопряжения */
  hasSecret: boolean
  /** есть соединение с релеем */
  connected: boolean
  /** сколько телефонов сейчас в комнате */
  clients: number
  error: string | null
}

/** Рантайм-состояние бота для UI настроек (main -> renderer) */
export interface TelegramRuntimeState {
  enabled: boolean
  /** задан ли токен (сам токен наружу не отдаём) */
  hasToken: boolean
  /** реально ли запущен polling */
  running: boolean
  /** идёт запуск (валидация токена/подключение) — для спиннера */
  starting: boolean
  allowedChatIds: number[]
  groupChatId: number | null
  showOutputTail: boolean
  /** последняя ошибка запуска/работы, если есть */
  error: string | null
}

/** Событие смены статуса Claude в терминале (main -> renderer) */
export interface ClaudeStatusEvent {
  termId: string
  status: ClaudeStatus
  sessionId: string | null
  /** имя хука, вызвавшего переход (SessionStart, Stop, Notification, ...) */
  hookEvent: string
  /** текст Notification, если был */
  message?: string
}

// ============================================================
// IPC-каналы. invoke = renderer -> main c ответом,
// send = renderer -> main без ответа, on = main -> renderer.
// ============================================================
export const IPC = {
  // состояние
  stateGet: 'state:get', // invoke () => AppState
  stateChanged: 'state:changed', // on (AppState)

  // папки
  folderCreate: 'folder:create', // invoke (name) => FolderInfo
  folderRename: 'folder:rename', // invoke (id, name)
  folderUpdate: 'folder:update', // invoke (id, FolderPatch) — имя/цвет/иконка
  folderDelete: 'folder:delete', // invoke (id) — терминалы переносятся на первую папку
  folderSetActive: 'folder:setActive', // invoke (id)
  folderDetach: 'folder:detach', // invoke (id) — вынести папку в отдельное окно
  folderAttach: 'folder:attach', // invoke (id) — вернуть папку в главное окно

  // терминалы
  termCreate: 'term:create', // invoke ({folderId, cwd?, name?}) => TermInfo
  termWrite: 'term:write', // send (id, data)
  termResize: 'term:resize', // send (id, cols, rows)
  termClose: 'term:close', // invoke (id)
  termRestart: 'term:restart', // invoke (id) => TermInfo — новый shell в том же cwd
  termSetCwd: 'term:setCwd', // invoke (id, cwd) => TermInfo — новый shell в новом cwd
  termSetSsh: 'term:setSsh', // invoke (id, host | null, cwd?) => TermInfo — перенести на ssh-хост / сделать локальным
  termRename: 'term:rename', // invoke (id, name)
  termMoveToFolder: 'term:moveToFolder', // invoke (id, folderId)
  termMove: 'term:move', // invoke (id, folderId, beforeId | null) — порядок в сайдбаре
  termSetArchived: 'term:setArchived', // invoke (id, archived) — в архив вкладки / обратно
  termBindSession: 'term:bindSession', // invoke (id, sessionId | null)
  termRunClaude: 'term:runClaude', // invoke (id, mode: RunClaudeMode, sessionId?, extraArgs?)
  termData: 'term:data', // on (id, data)
  termExit: 'term:exit', // on (id, exitCode)

  // claude
  claudeListSessions: 'claude:listSessions', // invoke (projectPath?) => ClaudeSessionMeta[]
  claudeUsage: 'claude:usage', // invoke (projectPath, sessionId) => UsageStats | null
  claudeInstallHooks: 'claude:installHooks', // invoke () => {ok, error?}
  claudeStatus: 'claude:status', // on (ClaudeStatusEvent)
  questionAnswer: 'question:answer', // invoke (id, QuestionAnswer) — ответ уходит в сессию
  questionDismiss: 'question:dismiss', // invoke (id) — снять вопрос без ответа
  artifactRemove: 'artifact:remove', // invoke (id)
  artifactOpen: 'artifact:open', // invoke (id, reveal) — ссылку в браузере / файл в программе; reveal — показать в Finder
  openUrl: 'shell:open-url', // invoke (url) — ссылка из терминала: Chrome, обычный профиль, новое окно

  // ui
  uiSetFocusedTerm: 'ui:setFocusedTerm', // send (id | null) — для подавления уведомлений
  uiRevealTerm: 'ui:revealTerm', // on (termId) — клик по уведомлению
  termSerializeReq: 'term:serialize:req', // on (reqId, termId) — main просит буфер xterm (зеркало для телефона)
  termSerializeRes: 'term:serialize:res', // send (reqId, data)
  settingsSetAutoResume: 'settings:setAutoResume', // invoke (bool)
  settingsSetClaudeLaunch: 'settings:setClaudeLaunch', // invoke (ClaudeLaunchOptions)

  // telegram
  telegramGetRuntime: 'telegram:getRuntime', // invoke () => TelegramRuntimeState
  telegramSetToken: 'telegram:setToken', // invoke (token | null) => TelegramRuntimeState
  telegramPatchSettings: 'telegram:patchSettings', // invoke (Partial<TelegramSettings>) => TelegramRuntimeState
  telegramGenPairing: 'telegram:genPairing', // invoke () => { code, expiresAt }
  telegramRuntime: 'telegram:runtime', // on (TelegramRuntimeState)

  // мобильное приложение
  mobileGetRuntime: 'mobile:getRuntime', // invoke () => MobileRuntimeState
  mobilePatchSettings: 'mobile:patchSettings', // invoke (Partial<MobileSettings>) => MobileRuntimeState
  mobileGetPairing: 'mobile:getPairing', // invoke () => string | null — код сопряжения (advterm://pair?…)
  mobileGenPairing: 'mobile:genPairing', // invoke () => string — новый секрет (старые телефоны отвязываются)
  mobileRuntime: 'mobile:runtime', // on (MobileRuntimeState)

  // worktrees (V2)
  wtList: 'wt:list', // invoke (projectPath) => WorktreeInfo[]
  wtCreateTerminal: 'wt:createTerminal', // invoke ({folderId, projectPath, branch, name?}) => TermInfo
  wtRemove: 'wt:remove', // invoke (termId) => {ok, error?}
  wtDiff: 'wt:diff', // invoke (termId) => string (git diff против main)
  projectConfigGet: 'project:configGet', // invoke (projectPath) => ProjectConfig
  projectConfigSet: 'project:configSet' // invoke (ProjectConfig)
} as const

// ============================================================
// API, доступное renderer'у как window.api (реализовано в preload)
// ============================================================
export interface AdvTermApi {
  // состояние
  getState(): Promise<AppState>
  onStateChanged(cb: (s: AppState) => void): () => void

  // папки
  createFolder(name: string): Promise<FolderInfo>
  renameFolder(id: string, name: string): Promise<void>
  updateFolder(id: string, patch: FolderPatch): Promise<void>
  deleteFolder(id: string): Promise<void>
  setActiveFolder(id: string): Promise<void>
  detachFolder(id: string): Promise<void>
  attachFolder(id: string): Promise<void>

  // терминалы
  createTerminal(opts: { folderId: string; cwd?: string; name?: string; sshHost?: string }): Promise<TermInfo>
  writeTerminal(id: string, data: string): void
  resizeTerminal(id: string, cols: number, rows: number): void
  closeTerminal(id: string): Promise<void>
  restartTerminal(id: string): Promise<TermInfo>
  setTerminalCwd(id: string, cwd: string): Promise<TermInfo | undefined>
  setTerminalSsh(id: string, host: string | null, cwd?: string): Promise<TermInfo | undefined>
  renameTerminal(id: string, name: string): Promise<void>
  moveTerminalToFolder(id: string, folderId: string): Promise<void>
  /** переставить терминал: в папку folderId перед beforeId (null — в конец) */
  moveTerminal(id: string, folderId: string, beforeId: string | null): Promise<void>
  setTerminalArchived(id: string, archived: boolean): Promise<void>
  bindSession(id: string, sessionId: string | null): Promise<void>
  runClaude(id: string, mode: RunClaudeMode, sessionId?: string, extraArgs?: string): Promise<void>
  onTermData(cb: (id: string, data: string) => void): () => void
  onTermExit(cb: (id: string, exitCode: number) => void): () => void

  // claude
  listClaudeSessions(projectPath?: string): Promise<ClaudeSessionMeta[]>
  getUsage(projectPath: string, sessionId: string): Promise<UsageStats | null>
  installHooks(): Promise<{ ok: boolean; error?: string }>
  onClaudeStatus(cb: (e: ClaudeStatusEvent) => void): () => void
  /** ответить на вопрос сессии (панель «Вопросы») */
  answerQuestion(id: string, answer: QuestionAnswer): Promise<void>
  dismissQuestion(id: string): Promise<void>
  /** артефакты сессий (окно «Артефакты») */
  removeArtifact(id: string): Promise<void>
  openArtifact(id: string, reveal?: boolean): Promise<void>
  /** ссылка из текста терминала — в Chrome (обычный профиль, новое окно) */
  openUrl(url: string): Promise<void>

  // ui
  setFocusedTerm(id: string | null): void
  onRevealTerm(cb: (termId: string) => void): () => void
  /** main просит сериализованный буфер xterm терминала ('' — здесь не смонтирован) */
  onSerializeRequest(cb: (termId: string) => string): () => void
  setAutoResumeSessions(v: boolean): Promise<void>
  setClaudeLaunch(opts: ClaudeLaunchOptions): Promise<void>

  // telegram
  getTelegramRuntime(): Promise<TelegramRuntimeState>
  setTelegramToken(token: string | null): Promise<TelegramRuntimeState>
  patchTelegramSettings(patch: Partial<TelegramSettings>): Promise<TelegramRuntimeState>
  generateTelegramPairingCode(): Promise<{ code: string; expiresAt: number }>
  onTelegramRuntime(cb: (s: TelegramRuntimeState) => void): () => void

  // мобильное приложение
  getMobileRuntime(): Promise<MobileRuntimeState>
  patchMobileSettings(patch: Partial<MobileSettings>): Promise<MobileRuntimeState>
  getMobilePairing(): Promise<string | null>
  generateMobilePairing(): Promise<string>
  onMobileRuntime(cb: (s: MobileRuntimeState) => void): () => void

  // worktrees (V2)
  listWorktrees(projectPath: string): Promise<WorktreeInfo[]>
  createWorktreeTerminal(opts: {
    folderId: string
    projectPath: string
    branch: string
    name?: string
  }): Promise<TermInfo>
  removeWorktree(termId: string): Promise<{ ok: boolean; error?: string }>
  worktreeDiff(termId: string): Promise<string>
  getProjectConfig(projectPath: string): Promise<ProjectConfig>
  setProjectConfig(cfg: ProjectConfig): Promise<void>
}
