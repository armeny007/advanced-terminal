// Протокол «приложение на Mac (host) ↔ мобильное приложение (client)» через релей.
// Сообщения — JSON, зашифрованный на концах (ChaCha20-Poly1305, ключ из секрета сопряжения).
// Этот файл импортируется мобильным приложением (mobile/) только как типы — держать без кода.
import type { Artifact, ClaudeStatus, Question, QuestionAnswer } from './types'

export interface MobileFolder {
  id: string
  name: string
  icon?: string
  color?: string
}

export interface MobileTerm {
  id: string
  folderId: string
  name: string
  status: ClaudeStatus
  cwd: string
  sshHost?: string | null
  claudeSessionId: string | null
  archived?: boolean
  alive: boolean
}

/** кусок строки экрана с одинаковым стилем; цвета — '#rrggbb', без поля — цвет по умолчанию */
export interface ScreenSeg {
  s: string
  fg?: string
  bg?: string
  /** bold */
  b?: 1
  /** dim */
  d?: 1
  /** inverse (fg/bg меняются местами на клиенте — он знает цвета по умолчанию) */
  i?: 1
}

/** host → client */
export type HostMsg =
  | { t: 'state'; folders: MobileFolder[]; terminals: MobileTerm[] }
  /** текущий экран терминала — для подписанного терминала. text — без ANSI (для старых клиентов),
   *  lines — те же строки со стилями: без них не видно выделения в меню Claude (оно только цветом).
   *  history — строки прокрутки над экраном; поле есть только когда история изменилась (шлётся реже) */
  | { t: 'screen'; termId: string; text: string; lines?: ScreenSeg[][]; history?: ScreenSeg[][] }
  | { t: 'attention'; termId: string; status: ClaudeStatus; message?: string; completed: boolean }
  /** открытые вопросы сессий владельцу — полный список при каждом изменении */
  | { t: 'questions'; list: Question[] }
  /** артефакты сессий (отчёты, ссылки) — полный список при каждом изменении */
  | { t: 'artifacts'; list: Artifact[] }

export type MobileKey = 'enter' | 'esc' | 'up' | 'down' | 'left' | 'right' | 'tab' | 'shift-tab' | 'ctrl-c'

/** client → host */
export type ClientMsg =
  | { t: 'hello' }
  /** следить за экраном терминала (null — отписаться) */
  | { t: 'sub'; termId: string | null }
  | { t: 'prompt'; termId: string; text: string }
  | { t: 'key'; termId: string; key: MobileKey }
  /** прокрутка внутри TUI (Claude листает транскрипт колесом мыши): n событий колеса */
  | { t: 'scroll'; termId: string; dir: 'up' | 'down'; pages: number }
  | { t: 'claude'; termId: string; mode: 'new' | 'continue' | 'resume' | 'restart' }
  | { t: 'archive'; termId: string; archived: boolean }
  | { t: 'newterm'; folderId: string }
  /** ответ на вопрос сессии / снять вопрос без ответа */
  | { t: 'answer'; id: string; answer: QuestionAnswer }
  | { t: 'dismiss'; id: string }
  /** убрать артефакт из списка */
  | { t: 'artifactRemove'; id: string }

/** Код сопряжения, который показывается в QR: advterm://pair?relay=…&key=… */
export const PAIR_SCHEME = 'advterm://pair'
