// node-pty: жизненный цикл shell-процессов + IPC состояния/папок/терминалов/ui.
import { app } from 'electron'
import type { IpcMain } from 'electron'
import * as pty from 'node-pty'
import type { IPty } from 'node-pty'
import { randomUUID } from 'crypto'
import { homedir } from 'os'
import { IPC } from '../shared/types'
import type { ClaudeLaunchOptions, FolderInfo, FolderPatch, RunClaudeMode, TermInfo } from '../shared/types'
import type { CreateTerminalOpts, PtyManager, Store } from './contracts'
import { FOLDER_COLORS } from './store'
import { BIN_DIR, EVENTS_DIR } from './paths'
import { runtime, send } from './runtime'
import { sessionFileExists } from './claude/usage'
import { getRemoteEventsPort, remotePortFor } from './claude/remoteEvents'
import { installRemoteHooks } from './claude/remoteHooks'

/** сколько последних байт вывода держим на терминал (для показа в Telegram) */
const OUTPUT_BUFFER_MAX = 16_384

export function initPty(ipcMain: IpcMain, store: Store): PtyManager {
  const ptys = new Map<string, IPty>()
  // кольцевой буфер последнего вывода по терминалу (сырой, с ANSI)
  const outputs = new Map<string, string>()
  // подписчики сырого вывода (зеркало экрана для телефона) и размеры pty
  const outputListeners = new Set<(id: string, data: string) => void>()
  const sizes = new Map<string, { cols: number; rows: number }>()

  function spawnShell(id: string, cwd: string, sshHost?: string | null): void {
    const env = {
      ...process.env,
      ADVTERM_TERM_ID: id,
      ADVTERM_EVENTS_DIR: EVENTS_DIR,
      PATH: `${BIN_DIR}:${process.env.PATH ?? ''}`, // advterm-ask для сессий Claude
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor'
    }
    const opts = { name: 'xterm-256color', ...sizeFor(id), env }
    let p: IPty
    if (sshHost) {
      // login-shell на удалённом хосте; события hooks возвращаются обратным туннелем
      // (-R) в локальный HTTP-приёмник, адрес которого hook.sh берёт из ADVTERM_EVENTS_URL
      const rport = remotePortFor(id)
      const lport = getRemoteEventsPort()
      const args = ['-t', '-o', 'ServerAliveInterval=30']
      if (lport) args.push('-R', `127.0.0.1:${rport}:127.0.0.1:${lport}`)
      const remoteCmd =
        `cd ${remoteQuote(cwd)} 2>/dev/null; ` +
        `export ADVTERM_TERM_ID=${id} ADVTERM_EVENTS_URL=http://127.0.0.1:${rport}/ PATH="$HOME/.advanced-terminal/bin:$PATH"; exec "$SHELL" -l`
      p = pty.spawn('ssh', [...args, sshHost, remoteCmd], { ...opts, cwd: homedir() })
    } else {
      p = pty.spawn(process.env.SHELL || '/bin/zsh', ['-l'], { ...opts, cwd })
    }
    ptys.set(id, p)
    p.onData((data) => {
      send(IPC.termData, id, data)
      const next = (outputs.get(id) ?? '') + data
      outputs.set(id, next.length > OUTPUT_BUFFER_MAX ? next.slice(next.length - OUTPUT_BUFFER_MAX) : next)
      for (const cb of outputListeners) cb(id, data)
    })
    p.onExit(({ exitCode }) => {
      // если терминал уже перезапущен/закрыт, этот exit — от старого процесса
      if (ptys.get(id) !== p) return
      ptys.delete(id)
      store.updateTerminal(id, { alive: false, status: 'none' })
      send(IPC.termExit, id, exitCode)
    })
  }

  // путь для `cd` в команде ssh: '~' оставляем голым (раскрывает удалённый shell), остальное — в кавычках
  function remoteQuote(path: string): string {
    const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
    if (path === '~' || path === '') return '~'
    if (path.startsWith('~/')) return '~/' + q(path.slice(2))
    return q(path)
  }

  // hooks на ssh-хосте ставим при появлении там терминала; результат — в вывод терминала
  function setupRemoteHooks(id: string, host: string): void {
    void installRemoteHooks(host).then((r) => {
      if (!ptys.has(id)) return
      const msg = r.ok
        ? `\x1b[32m✓ hooks Claude установлены на ${host}\x1b[0m`
        : `\x1b[33m⚠ Не удалось установить hooks Claude на ${host}: ${r.error ?? ''}\x1b[0m`
      send(IPC.termData, id, `\r\n${msg}\r\n`)
    })
  }

  function killTerminal(id: string): void {
    const p = ptys.get(id)
    if (!p) return
    ptys.delete(id) // до kill, чтобы onExit не трогал store
    outputs.delete(id) // старый вывод не смешиваем с новым после перезапуска
    p.kill()
  }

  function createTerminal(opts: CreateTerminalOpts): TermInfo {
    const id = randomUUID()
    const term: TermInfo = {
      id,
      folderId: opts.folderId,
      name: opts.name || `Терминал ${store.getState().terminals.length + 1}`,
      cwd: opts.cwd || (opts.sshHost ? '~' : homedir()),
      claudeSessionId: null,
      status: 'none',
      worktree: opts.worktree ?? null,
      createdAt: Date.now(),
      alive: true,
      sshHost: opts.sshHost ?? null
    }
    store.addTerminal(term)
    spawnShell(id, term.cwd, term.sshHost)
    if (term.sshHost) setupRemoteHooks(id, term.sshHost)
    return term
  }

  function writeToTerminal(id: string, data: string): void {
    const p = ptys.get(id)
    if (!p) return
    // пользователь отвечает — значит терминал уже не «ждёт ввода»/«разрешение»
    // (снимаем ложный бейдж; следующий hook Claude уточнит статус)
    const t = store.getTerminal(id)
    if (t && (t.status === 'needs_input' || t.status === 'permission')) {
      store.updateTerminal(id, { status: 'working' })
    }
    p.write(data)
  }

  // навигация по TUI-меню (стрелки) — не ответ, статус «ждёт ввода»/«разрешение» не снимаем
  function writeRaw(id: string, data: string): void {
    ptys.get(id)?.write(data)
  }

  function restartTerminal(id: string): TermInfo | undefined {
    const t = store.getTerminal(id)
    if (!t) return undefined
    killTerminal(id)
    spawnShell(id, t.cwd, t.sshHost)
    return store.updateTerminal(id, { alive: true, status: 'none' })
  }

  function setTerminalCwd(id: string, cwd: string): TermInfo | undefined {
    const t = store.getTerminal(id)
    if (!t) return undefined
    killTerminal(id)
    spawnShell(id, cwd, t.sshHost)
    return store.updateTerminal(id, { cwd, alive: true, status: 'none' })
  }

  function setTerminalSsh(id: string, host: string | null, cwd?: string): TermInfo | undefined {
    const t = store.getTerminal(id)
    if (!t) return undefined
    const nextCwd = cwd || (host ? '~' : homedir())
    killTerminal(id)
    spawnShell(id, nextCwd, host)
    if (host) setupRemoteHooks(id, host)
    return store.updateTerminal(id, { sshHost: host, cwd: nextCwd, alive: true, status: 'none' })
  }

  // сессия в архиве не работает: shell убиваем вместе с Claude, привязка к сессии остаётся
  // (транскрипт, вопросы и артефакты на месте); при возврате — новый shell и resume
  function setArchived(id: string, archived: boolean): void {
    const t = store.getTerminal(id)
    if (!t) return
    if (archived) {
      killTerminal(id)
      store.updateTerminal(id, { archived, alive: false, status: 'none' })
      return
    }
    store.updateTerminal(id, { archived })
    if (ptys.has(id)) return
    spawnShell(id, t.cwd, t.sshHost)
    store.updateTerminal(id, { alive: true, status: 'none' })
    if (t.claudeSessionId) runClaude(id, 'resume', t.claudeSessionId)
  }

  function runClaude(id: string, mode: RunClaudeMode, sessionId?: string, extraArgs?: string): void {
    const p = ptys.get(id)
    if (!p) return
    const extra = extraArgs && extraArgs.trim() ? ' ' + extraArgs.trim() : ''
    if (mode === 'new') {
      const sid = randomUUID()
      store.updateTerminal(id, { claudeSessionId: sid })
      p.write(`claude --session-id ${sid}${extra}\r`)
    } else if (mode === 'resume') {
      if (!sessionId) return
      void resumeIfExists(id, p, sessionId, extra)
    } else {
      // привязка сессии придёт позже через hook SessionStart
      p.write(`claude --continue${extra}\r`)
    }
  }

  // Возобновление привязанной сессии: сперва проверяем, что беседа ещё жива в
  // истории Claude. Если её удалили (Claude чистит старые / она не сохранилась),
  // не запускаем обречённый `claude --resume` (он падает «No conversation found»
  // и оставляет пустой shell) — сбрасываем мёртвую привязку и подсказываем.
  async function resumeIfExists(id: string, p: IPty, sessionId: string, extra: string): Promise<void> {
    // история удалённого (ssh) терминала лежит на хосте — локально проверить нельзя
    if (!store.getTerminal(id)?.sshHost && !(await sessionFileExists(sessionId))) {
      store.updateTerminal(id, { claudeSessionId: null })
      send(
        IPC.termData,
        id,
        `\r\n\x1b[33m⚠ Сессия ${sessionId.slice(0, 8)} удалена из истории Claude — привязка сброшена.\r\n` +
          `  Запустите новую сессию или «Продолжить последнюю».\x1b[0m\r\n`
      )
      return
    }
    if (ptys.get(id) !== p) return // терминал перезапустили, пока шла проверка
    store.updateTerminal(id, { claudeSessionId: sessionId })
    p.write(`claude --resume ${sessionId}${extra}\r`)
  }

  function getRecentOutput(id: string): string {
    return outputs.get(id) ?? ''
  }

  function onOutput(cb: (id: string, data: string) => void): () => void {
    outputListeners.add(cb)
    return () => outputListeners.delete(cb)
  }

  function getSize(id: string): { cols: number; rows: number } {
    return sizes.get(id) ?? { cols: 80, rows: 24 }
  }

  // размер для нового pty: свой (карточка уже измерена — напр. перезапуск shell, когда
  // ResizeObserver не сработает) или любой измеренной карточки (скрытые вкладки при старте
  // измерить нельзя, а Claude в них возобновляется и рисует транскрипт на 80 колонок)
  function sizeFor(id: string): { cols: number; rows: number } {
    return sizes.get(id) ?? sizes.values().next().value ?? { cols: 80, rows: 24 }
  }

  store.onChange((s) => send(IPC.stateChanged, s))

  // восстановление раскладки после перезапуска приложения: те же id, новые shell'ы
  for (const t of store.getState().terminals) {
    if (t.archived) {
      store.updateTerminal(t.id, { alive: false, status: 'none' }) // архив не запускаем
      continue
    }
    spawnShell(t.id, t.cwd, t.sshHost)
    store.updateTerminal(t.id, { alive: true })
  }

  // --- состояние ---
  ipcMain.handle(IPC.stateGet, () => store.getState())

  // --- папки ---
  ipcMain.handle(IPC.folderCreate, (_e, name: string): FolderInfo => {
    // цвет по кругу из палитры, чтобы новые папки визуально различались
    const color = FOLDER_COLORS[store.getState().folders.length % FOLDER_COLORS.length]
    const folder: FolderInfo = { id: randomUUID(), name, color }
    store.addFolder(folder)
    return folder
  })
  ipcMain.handle(IPC.folderRename, (_e, id: string, name: string) => store.renameFolder(id, name))
  ipcMain.handle(IPC.folderUpdate, (_e, id: string, patch: FolderPatch) =>
    store.updateFolder(id, patch)
  )
  ipcMain.handle(IPC.folderDelete, (_e, id: string) => store.deleteFolder(id))
  ipcMain.handle(IPC.folderSetActive, (_e, id: string) => store.setActiveFolder(id))

  // --- терминалы ---
  ipcMain.handle(IPC.termCreate, (_e, opts: CreateTerminalOpts) => createTerminal(opts))
  ipcMain.on(IPC.termWrite, (_e, id: string, data: string) => writeToTerminal(id, data))
  ipcMain.on(IPC.termResize, (_e, id: string, cols: number, rows: number) => {
    try {
      sizes.set(id, { cols, rows })
      ptys.get(id)?.resize(cols, rows)
      // ещё не измеренные (скрытые карточки) следуют за измеренными — см. sizeFor
      for (const [tid, p] of ptys) if (!sizes.has(tid)) p.resize(cols, rows)
    } catch {
      // pty мог умереть между проверкой и resize
    }
  })
  ipcMain.handle(IPC.termClose, (_e, id: string) => {
    killTerminal(id)
    store.removeTerminal(id)
  })
  ipcMain.handle(IPC.termRestart, (_e, id: string): TermInfo | undefined => restartTerminal(id))
  ipcMain.handle(IPC.termSetCwd, (_e, id: string, cwd: string): TermInfo | undefined =>
    setTerminalCwd(id, cwd)
  )
  ipcMain.handle(IPC.termSetSsh, (_e, id: string, host: string | null, cwd?: string) =>
    setTerminalSsh(id, host, cwd)
  )
  ipcMain.handle(IPC.termRename, (_e, id: string, name: string) => {
    store.updateTerminal(id, { name })
  })
  ipcMain.handle(IPC.termMoveToFolder, (_e, id: string, folderId: string) => {
    store.updateTerminal(id, { folderId })
  })
  ipcMain.handle(IPC.termMove, (_e, id: string, folderId: string, beforeId: string | null) => {
    store.moveTerminal(id, folderId, beforeId)
  })
  ipcMain.handle(IPC.termSetArchived, (_e, id: string, archived: boolean) => setArchived(id, archived))
  ipcMain.handle(IPC.termBindSession, (_e, id: string, sessionId: string | null) => {
    store.updateTerminal(id, { claudeSessionId: sessionId })
  })
  ipcMain.handle(
    IPC.termRunClaude,
    (_e, id: string, mode: RunClaudeMode, sessionId?: string, extraArgs?: string) =>
      runClaude(id, mode, sessionId, extraArgs)
  )

  // --- ui / настройки ---
  ipcMain.on(IPC.uiSetFocusedTerm, (_e, id: string | null) => {
    runtime.focusedTermId = id
  })
  ipcMain.handle(IPC.settingsSetAutoResume, (_e, v: boolean) => store.setAutoResumeSessions(v))
  ipcMain.handle(IPC.settingsSetClaudeLaunch, (_e, opts: ClaudeLaunchOptions) =>
    store.setClaudeLaunch(opts)
  )

  // node-pty на выходе иногда роняет процесс с SIGABRT: его threadsafe-колбэк
  // (onExit/onData из pty.node) дёргается уже во время сноса Node-окружения
  // (node::FreeEnvironment) и кидает исключение → std::terminate → abort
  // («Electron quit unexpectedly»). Поэтому на первом before-quit отменяем выход,
  // глушим все pty и даём их потокам завершиться, затем выходим по-настоящему.
  let ptysDisposed = false
  app.on('before-quit', (e) => {
    if (ptysDisposed || ptys.size === 0) return
    e.preventDefault()
    ptysDisposed = true
    for (const p of ptys.values()) {
      try {
        p.kill()
      } catch {
        // pty мог уже умереть
      }
    }
    ptys.clear()
    setTimeout(() => app.quit(), 200)
  })

  return {
    createTerminal,
    writeToTerminal,
    writeRaw,
    killTerminal,
    restartTerminal,
    setTerminalCwd,
    setTerminalSsh,
    setArchived,
    runClaude,
    getRecentOutput,
    onOutput,
    getSize
  }
}
