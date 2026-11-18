import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClaudeSessionMeta, TermInfo } from '../../shared/types'
import { bus } from './lib/bus'
import { useAppState } from './lib/useAppState'
import { basename } from './lib/status'
import { TopBar } from './components/TopBar'
import { Folder } from './components/Folder'
import { Sidebar } from './components/Sidebar'
import { Dashboard } from './components/Dashboard'
import { Questions } from './components/Questions'
import { Artifacts } from './components/Artifacts'
import { SessionsBrowser } from './components/SessionsBrowser'
import { GlobalSearch } from './components/GlobalSearch'
import type { SearchResult } from './components/GlobalSearch'
import { WorktreeDialog } from './components/WorktreeDialog'
import { DiffModal } from './components/DiffModal'
import { ClaudeFlagsDialog, buildClaudeArgs } from './components/ClaudeFlagsDialog'
import { TelegramSettings } from './components/TelegramSettings'
import { MobileSettings } from './components/MobileSettings'
import { PromptModal } from './lib/ui'

type Modal =
  | { type: 'sessions'; bindTermId: string | null; filterCwd: string | null }
  | { type: 'worktree' }
  | { type: 'diff'; term: TermInfo }
  | { type: 'folderPath' }
  | { type: 'changeCwd'; term: TermInfo }
  | { type: 'ssh'; term: TermInfo | null }
  | { type: 'claudeNew'; term: TermInfo }
  | { type: 'telegram' }
  | { type: 'mobile' }
  | { type: 'questions'; termId: string | null }
  | { type: 'artifacts'; termId: string | null }
  | null

/** soloFolderId задан у окна отдельной папки (режим одной папки без вкладок) */
export default function App({ soloFolderId }: { soloFolderId?: string }): React.JSX.Element {
  const solo = soloFolderId != null
  const state = useAppState()
  const [view, setView] = useState<'grid' | 'dashboard'>('grid')
  const [modal, setModal] = useState<Modal>(null)
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [highlight, setHighlight] = useState<string | null>(null)
  const sessionsCache = useRef<ClaudeSessionMeta[]>([])
  const [hooksDismissed, setHooksDismissed] = useState(false)
  const [resumeList, setResumeList] = useState<TermInfo[]>([])
  // левая панель со списком терминалов; состояние помним между запусками
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem('advterm.sidebar') !== '0')
  const toggleSidebar = (): void =>
    setSidebarOpen((v) => {
      localStorage.setItem('advterm.sidebar', v ? '0' : '1')
      return !v
    })
  const startupDone = useRef(false)

  useEffect(() => bus.start(), [])
  useEffect(() => window.api.onSerializeRequest((id) => bus.serialize(id, 300)), [])

  useEffect(() => {
    window.api.listClaudeSessions().then((s) => (sessionsCache.current = s))
  }, [])

  // возобновить привязанные Claude-сессии в восстановленных терминалах (с разбежкой)
  const resumeAll = useCallback((terms: TermInfo[]) => {
    terms.forEach((t, i) => {
      if (t.claudeSessionId) setTimeout(() => window.api.runClaude(t.id, 'resume', t.claudeSessionId!), i * 250)
    })
  }, [])

  // при первом запуске: либо авто-возобновление, либо баннер с предложением
  useEffect(() => {
    if (solo || startupDone.current || state.folders.length === 0) return
    startupDone.current = true
    const resumable = state.terminals.filter((t) => t.claudeSessionId && t.status === 'none')
    if (resumable.length === 0) return
    if (state.autoResumeSessions) resumeAll(resumable)
    else setResumeList(resumable)
  }, [state, solo, resumeAll])

  // В главном окне не показываем вынесенные папки; окно отдельной папки — только её.
  const soloFolder = solo ? state.folders.find((f) => f.id === soloFolderId) : undefined
  const visibleFolders = solo
    ? soloFolder
      ? [soloFolder]
      : []
    : state.folders.filter((f) => !state.detachedFolderIds.includes(f.id))
  const activeId = solo
    ? soloFolderId!
    : state.detachedFolderIds.includes(state.activeFolderId)
      ? (visibleFolders[0]?.id ?? state.activeFolderId)
      : state.activeFolderId
  const effectiveFolderId = solo ? soloFolderId! : state.activeFolderId

  // запрос «развернуть терминал на всю папку» (из сайдбара); { id, n } — чтобы повторный
  // выбор того же терминала тоже срабатывал
  const [maximizeReq, setMaximizeReq] = useState<{ id: string; n: number } | null>(null)
  // текущий терминал — последний, в который ушёл фокус ввода (выделяется в сайдбаре)
  const [currentId, setCurrentId] = useState<string | null>(null)
  useEffect(() => {
    const onFocusIn = (e: FocusEvent): void => {
      const id = (e.target as Element | null)?.closest?.('.term-card')?.getAttribute('data-term-id')
      if (id) setCurrentId(id)
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [])

  const revealTerm = useCallback(
    (term: TermInfo, maximize = false) => {
      if (solo && term.folderId !== soloFolderId) return
      setView('grid')
      if (!solo) window.api.setActiveFolder(term.folderId)
      if (maximize) setMaximizeReq((r) => ({ id: term.id, n: (r?.n ?? 0) + 1 }))
      setHighlight(term.id)
      setTimeout(() => bus.focus(term.id), 120)
      setTimeout(() => setHighlight(null), 1500)
    },
    [solo, soloFolderId]
  )

  useEffect(() => {
    return window.api.onRevealTerm((termId) => {
      const t = state.terminals.find((x) => x.id === termId)
      if (t) revealTerm(t)
    })
  }, [state.terminals, revealTerm])

  const newTerminal = useCallback(
    (cwd?: string) => {
      window.api.createTerminal({ folderId: effectiveFolderId, cwd })
    },
    [effectiveFolderId]
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!solo && (e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setSearchOpen(true)
        ;(document.querySelector('.global-search') as HTMLInputElement | null)?.focus()
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 't') {
        e.preventDefault()
        newTerminal()
      }
      if (!solo && (e.metaKey || e.ctrlKey) && e.key === 'b') {
        e.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [newTerminal, solo])

  const pickSearch = (r: SearchResult): void => {
    setSearch('')
    setSearchOpen(false)
    if (r.kind === 'terminal' && r.term) revealTerm(r.term)
    else if (r.kind === 'folder' && r.folderId) {
      setView('grid')
      window.api.setActiveFolder(r.folderId)
    } else if (r.kind === 'session' && r.session) {
      const s = r.session
      window.api
        .createTerminal({ folderId: effectiveFolderId, cwd: s.projectPath, name: basename(s.projectPath) })
        .then((t) => window.api.runClaude(t.id, 'resume', s.sessionId))
    }
  }

  const openSessions = (bindTermId: string, cwd: string): void =>
    setModal({ type: 'sessions', bindTermId, filterCwd: cwd })

  const lastCwd = state.terminals.length > 0 ? state.terminals[state.terminals.length - 1].cwd : ''

  const renderFolder = (folderId: string): React.JSX.Element | null => {
    const f = visibleFolders.find((x) => x.id === folderId)
    if (!f) return null
    return (
      <Folder
        key={f.id}
        folder={f}
        terminals={state.terminals.filter((t) => t.folderId === f.id)}
        allFolders={state.folders}
        active={f.id === activeId}
        questions={state.questions}
        onOpenQuestions={(term) => setModal({ type: 'questions', termId: term.id })}
        artifacts={state.artifacts}
        onOpenArtifacts={(term) => setModal({ type: 'artifacts', termId: term.id })}
        highlightTermId={highlight}
        maximizeReq={maximizeReq}
        onNewTerminal={() => newTerminal()}
        onNewInFolder={() => setModal({ type: 'folderPath' })}
        onNewWorktree={() => setModal({ type: 'worktree' })}
        onNewSsh={() => setModal({ type: 'ssh', term: null })}
        onNewClaudeSession={(term) => setModal({ type: 'claudeNew', term })}
        onOpenSessions={openSessions}
        onChangeCwd={(term) => setModal({ type: 'changeCwd', term })}
        onSetSsh={(term) => setModal({ type: 'ssh', term })}
        onWorktreeDiff={(term) => setModal({ type: 'diff', term })}
      />
    )
  }

  return (
    <div className="app">
      {solo ? (
        <div className="topbar solo-topbar">
          <span className="solo-title">
            {soloFolder?.icon && <span className="tab-icon">{soloFolder.icon}</span>}
            <span
              className="solo-dot"
              style={{ background: soloFolder?.color || '#6c7086' }}
            />
            {soloFolder?.name ?? 'Папка'}
          </span>
          <div className="topbar-right">
            <button className="btn primary" onClick={() => newTerminal()}>
              + Терминал
            </button>
            <button className="btn" onClick={() => window.api.attachFolder(soloFolderId!)}>
              ⧉ Вернуть в главное окно
            </button>
          </div>
        </div>
      ) : (
        <TopBar
          state={state}
          view={view}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={toggleSidebar}
          onSetView={setView}
          onOpenQuestions={() => setModal({ type: 'questions', termId: null })}
          onOpenArtifacts={() => setModal({ type: 'artifacts', termId: null })}
          onOpenSessions={() => setModal({ type: 'sessions', bindTermId: null, filterCwd: null })}
          onOpenSettings={() => setModal({ type: 'telegram' })}
          onOpenMobile={() => setModal({ type: 'mobile' })}
          search={search}
          onSearchChange={(v) => {
            setSearch(v)
            setSearchOpen(true)
          }}
          onSearchFocus={() => setSearchOpen(true)}
        />
      )}

      {!solo && searchOpen && search.trim() && (
        <GlobalSearch
          query={search}
          state={state}
          sessions={sessionsCache.current}
          onClose={() => setSearchOpen(false)}
          onPick={pickSearch}
        />
      )}

      {!solo && !state.hooksInstalled && !hooksDismissed && (
        <div className="hooks-banner">
          <span>Для индикаторов статуса Claude Code нужно установить hooks в ~/.claude/settings.json</span>
          <button
            className="btn small"
            onClick={async () => {
              const res = await window.api.installHooks()
              if (!res.ok) window.alert('Не удалось установить hooks: ' + (res.error ?? ''))
            }}
          >
            Установить
          </button>
          <button className="btn small ghost" onClick={() => setHooksDismissed(true)}>
            Скрыть
          </button>
        </div>
      )}

      {!solo && resumeList.length > 0 && (
        <div className="resume-banner">
          <span>Возобновить Claude-сессии в восстановленных терминалах: {resumeList.length}</span>
          <button
            className="btn small"
            onClick={() => {
              resumeAll(resumeList)
              setResumeList([])
            }}
          >
            Восстановить все
          </button>
          <label className="resume-auto">
            <input
              type="checkbox"
              onChange={(e) => {
                window.api.setAutoResumeSessions(e.target.checked)
                if (e.target.checked) {
                  resumeAll(resumeList)
                  setResumeList([])
                }
              }}
            />
            всегда при запуске
          </label>
          <button className="btn small ghost" onClick={() => setResumeList([])}>
            Скрыть
          </button>
        </div>
      )}

      <div className="content">
        {!solo && sidebarOpen && (
          <Sidebar
            state={state}
            activeFolderId={activeId}
            currentTermId={currentId}
            onPickTerm={(t) => revealTerm(t, true)}
            onPickQuestions={(term) => setModal({ type: 'questions', termId: term.id })}
          />
        )}
        <div className="content-main">
          {solo ? (
            soloFolder ? (
              renderFolder(soloFolderId!)
            ) : (
              <div className="empty">
                <p>Папка закрыта</p>
              </div>
            )
          ) : view === 'dashboard' ? (
            <Dashboard state={state} onOpenTerm={revealTerm} />
          ) : (
            visibleFolders.map((p) => renderFolder(p.id))
          )}
        </div>
      </div>

      {modal?.type === 'sessions' && (
        <SessionsBrowser
          bindTermId={modal.bindTermId}
          filterCwd={modal.filterCwd}
          activeFolderId={effectiveFolderId}
          onClose={() => setModal(null)}
          onSessionsLoaded={(s) => (sessionsCache.current = s)}
        />
      )}
      {modal?.type === 'worktree' && (
        <WorktreeDialog
          defaultProjectPath={lastCwd}
          activeFolderId={effectiveFolderId}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'diff' && <DiffModal term={modal.term} onClose={() => setModal(null)} />}
      {modal?.type === 'telegram' && <TelegramSettings onClose={() => setModal(null)} />}
      {modal?.type === 'mobile' && <MobileSettings onClose={() => setModal(null)} />}
      {modal?.type === 'questions' && (
        <Questions
          state={state}
          filterTermId={modal.termId}
          onClearFilter={() => setModal({ type: 'questions', termId: null })}
          onOpenTerm={(term) => {
            setModal(null)
            revealTerm(term)
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'artifacts' && (
        <Artifacts
          state={state}
          filterTermId={modal.termId}
          onClearFilter={() => setModal({ type: 'artifacts', termId: null })}
          onOpenTerm={(term) => {
            setModal(null)
            revealTerm(term)
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'folderPath' && (
        <PromptModal
          title="Новый терминал в папке"
          placeholder="/путь/к/папке"
          initial={lastCwd}
          onSubmit={(dir) => newTerminal(dir)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'changeCwd' && (
        <PromptModal
          title={`Сменить папку — ${modal.term.name}`}
          placeholder="/путь/к/папке"
          initial={modal.term.cwd}
          onSubmit={(dir) => {
            const d = dir.trim()
            if (d) window.api.setTerminalCwd(modal.term.id, d)
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'ssh' && (
        <PromptModal
          title={modal.term ? `SSH-хост — ${modal.term.name}` : 'Новый терминал по SSH'}
          placeholder="хост:/путь (хост — как в ~/.ssh/config или user@host)"
          initial={modal.term?.sshHost ? `${modal.term.sshHost}:${modal.term.cwd}` : ''}
          onSubmit={(v) => {
            // формат как у scp: host[:path]; без пути — домашняя папка на хосте
            const i = v.indexOf(':')
            const host = (i < 0 ? v : v.slice(0, i)).trim()
            const cwd = i < 0 ? '~' : v.slice(i + 1).trim() || '~'
            if (!host) return
            if (modal.term) window.api.setTerminalSsh(modal.term.id, host, cwd)
            else
              window.api.createTerminal({
                folderId: effectiveFolderId,
                sshHost: host,
                cwd,
                name: host
              })
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'claudeNew' && (
        <ClaudeFlagsDialog
          initial={state.claudeLaunch}
          onLaunch={(opts) => {
            window.api.setClaudeLaunch(opts)
            window.api.runClaude(modal.term.id, 'new', undefined, buildClaudeArgs(opts))
            setModal(null)
          }}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  )
}
