// Интерфейсы модулей main-процесса. Реализации: store.ts (Store), pty.ts (PtyManager).
import type {
  AppState,
  ClaudeLaunchOptions,
  FolderInfo,
  FolderPatch,
  MobileSettings,
  ProjectConfig,
  Artifact,
  Question,
  RunClaudeMode,
  TelegramSettings,
  TermInfo,
  WorktreeBinding
} from '../shared/types'

export interface Store {
  getState(): AppState

  addFolder(p: FolderInfo): void
  renameFolder(id: string, name: string): void
  updateFolder(id: string, patch: FolderPatch): void
  /** терминалы удаляемой папки переносятся на первую оставшуюся */
  deleteFolder(id: string): void
  setActiveFolder(id: string): void

  addTerminal(t: TermInfo): void
  updateTerminal(id: string, patch: Partial<TermInfo>): TermInfo | undefined
  removeTerminal(id: string): void
  moveTerminal(id: string, folderId: string, beforeId: string | null): void
  getTerminal(id: string): TermInfo | undefined
  findTerminalBySession(sessionId: string): TermInfo | undefined

  /** вопросы сессий владельцу: добавить/заменить по id, изменить, удалить; удаление терминала удаляет его вопросы */
  upsertQuestion(q: Question): void
  updateQuestion(id: string, patch: Partial<Question>): Question | undefined
  removeQuestion(id: string): void
  /** снять все вопросы терминала (сессия завершилась или сменилась) */
  clearQuestions(termId: string): void

  /** артефакты сессий: добавить/заменить по id, удалить */
  upsertArtifact(a: Artifact): void
  removeArtifact(id: string): void

  setHooksInstalled(v: boolean): void
  setFolderDetached(id: string, detached: boolean): void
  setAutoResumeSessions(v: boolean): void
  setClaudeLaunch(opts: ClaudeLaunchOptions): void
  /** частичное обновление настроек Telegram-бота */
  setTelegram(patch: Partial<TelegramSettings>): void
  setMobile(patch: Partial<MobileSettings>): void

  getProjectConfig(projectPath: string): ProjectConfig
  setProjectConfig(cfg: ProjectConfig): void

  /** подписка на любое изменение состояния (для broadcast в renderer) */
  onChange(cb: (s: AppState) => void): void
}

export interface CreateTerminalOpts {
  folderId: string
  cwd?: string
  name?: string
  worktree?: WorktreeBinding | null
  sshHost?: string
}

export interface PtyManager {
  /** создаёт запись в store и запускает shell */
  createTerminal(opts: CreateTerminalOpts): TermInfo
  writeToTerminal(id: string, data: string): void
  /** запись в pty без изменения статуса (стрелки/навигация по меню — не ответ) */
  writeRaw(id: string, data: string): void
  /** убивает pty; запись в store не трогает */
  killTerminal(id: string): void
  /** перезапускает shell в том же cwd (тот же id) */
  restartTerminal(id: string): TermInfo | undefined
  /** меняет рабочую папку терминала: новый shell в новом cwd (тот же id) */
  setTerminalCwd(id: string, cwd: string): TermInfo | undefined
  /** переносит терминал на ssh-хост (или обратно на локальную машину при null): новый shell */
  setTerminalSsh(id: string, host: string | null, cwd?: string): TermInfo | undefined
  /** архив останавливает shell вместе с Claude; возврат поднимает shell и возобновляет привязанную сессию */
  setArchived(id: string, archived: boolean): void
  /** печатает в pty команду запуска claude (new/resume/continue) */
  runClaude(id: string, mode: RunClaudeMode, sessionId?: string, extraArgs?: string): void
  /** последний вывод терминала (кольцевой буфер), для показа в Telegram */
  getRecentOutput(id: string): string
  /** подписка на сырой вывод всех терминалов (зеркало экрана для телефона) */
  onOutput(cb: (id: string, data: string) => void): () => void
  /** текущий размер pty (cols/rows) */
  getSize(id: string): { cols: number; rows: number }
}
