import type { AppState, Artifact, TermInfo } from '../../../shared/types'
import { Modal } from '../lib/ui'

/** возраст: «5 мин», «2 ч», «3 д» */
function age(ts: number): string {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000))
  if (m < 60) return `${m} мин`
  if (m < 60 * 24) return `${Math.round(m / 60)} ч`
  return `${Math.round(m / 60 / 24)} д`
}

function ArtifactRow({
  a,
  term,
  folderName,
  onOpenTerm
}: {
  a: Artifact
  term: TermInfo | undefined
  folderName: string
  onOpenTerm: () => void
}): React.JSX.Element {
  return (
    <div className="q-row">
      <div className="q-head">
        <button className="q-term" onClick={onOpenTerm} title={term?.cwd}>
          {term?.name ?? 'терминал удалён'}
          <span className="muted small"> · {folderName}</span>
        </button>
        <span className="muted small">{age(a.createdAt)}</span>
        <button className="icon-btn q-dismiss" title="Убрать из списка" onClick={() => window.api.removeArtifact(a.id)}>
          ✕
        </button>
      </div>
      <button
        className="q-title"
        title={a.url ? 'Открыть в браузере' : 'Открыть файл'}
        onClick={() => window.api.openArtifact(a.id)}
      >
        <span className="sb-chevron">{a.url ? '🔗' : '📄'}</span>
        {a.title}
      </button>
      <div className="a-where muted small">
        <span className="a-target">{a.url ?? a.path}</span>
        {a.path && (
          <button className="btn small" onClick={() => window.api.openArtifact(a.id, true)}>
            в Finder
          </button>
        )}
      </div>
      {a.note && <div className="muted small">{a.note}</div>}
    </div>
  )
}

/** Окно «Артефакты»: итоговые отчёты и ссылки сессий, новые сверху */
export function Artifacts({
  state,
  filterTermId,
  onClearFilter,
  onOpenTerm,
  onClose
}: {
  state: AppState
  /** показать артефакты только этого терминала (открыто из его шапки) */
  filterTermId: string | null
  onClearFilter: () => void
  onOpenTerm: (term: TermInfo) => void
  onClose: () => void
}): React.JSX.Element {
  const filterTerm = state.terminals.find((t) => t.id === filterTermId)
  // артефакт показывается у терминала, в котором его сессия сейчас открыта; сессия не открыта — не показывается
  const termOf = (a: Artifact): TermInfo | undefined => state.terminals.find((t) => t.claudeSessionId === a.sessionId)
  const visible = state.artifacts.filter((a) => termOf(a))
  const list = visible
    .filter((a) => !filterTerm || a.sessionId === filterTerm.claudeSessionId)
    .sort((a, b) => b.createdAt - a.createdAt)
  return (
    <Modal onClose={onClose} width="62%">
      <div className="modal-head">
        <h3>{filterTerm ? `Артефакты терминала «${filterTerm.name}»` : 'Артефакты сессий'}</h3>
        <span className="muted small">{list.length}</span>
        {filterTerm && list.length < visible.length && (
          <button className="btn small" onClick={onClearFilter}>
            Показать все {visible.length}
          </button>
        )}
        <button className="icon-btn q-close" title="Закрыть (Esc)" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="modal-body">
        {list.length === 0 && <div className="muted">Артефактов нет</div>}
        {list.map((a) => {
          const term = termOf(a)
          const folder = state.folders.find((f) => f.id === term?.folderId)
          return (
            <ArtifactRow
              key={a.id}
              a={a}
              term={term}
              folderName={folder ? `${folder.icon ? folder.icon + ' ' : ''}${folder.name}` : ''}
              onOpenTerm={() => term && onOpenTerm(term)}
            />
          )
        })}
      </div>
    </Modal>
  )
}
