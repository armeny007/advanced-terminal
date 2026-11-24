// Установка hooks Claude Code в ~/.claude/settings.json и генерация hook-скрипта.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { CLAUDE_SETTINGS, HOOK_SCRIPT } from '../paths'

/** События, на которые ставится наш хук */
const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'Stop',
  'Notification',
  'SessionEnd',
  'PostToolUse',
  'PreToolUse' // только AskUserQuestion — вопросы владельцу в панели «Вопросы»
] as const

/** Минимум событий, при которых статус-машина работоспособна */
const REQUIRED_EVENTS = ['SessionStart', 'UserPromptSubmit', 'Stop', 'Notification'] as const

/** Наш хук опознаётся по этой подстроке в command (идемпотентность) */
const HOOK_MARKER = '.advanced-terminal/hook.sh'

const BACKUP_PATH = CLAUDE_SETTINGS + '.advterm-backup'

/** Содержимое hook.sh: пишет событие hooks Claude Code в спул-директорию */
export const HOOK_SCRIPT_CONTENT = `#!/bin/bash
# Advanced Terminal: пересылает события hooks Claude Code в приложение
[ -n "$ADVTERM_TERM_ID" ] || exit 0
# вывод SessionStart Claude Code добавляет в контекст сессии — так она узнаёт о командах приложения
if [ "$1" = SessionStart ]; then cat <<'CTX'
Ты в терминале Advanced Terminal; у владельца есть панели «Вопросы» и «Артефакты» (и на телефоне).
- Вопрос или просьбу о решении владельцу дублируй в панель: advterm-ask add --id Q1 --title "Коротко?" [--detail "…"] [--options "да|нет"]; когда решено: advterm-ask close --id Q1 --result "…".
- Итоговый отчёт или важную ссылку регистрируй в том же сообщении, где о них сообщаешь: advterm-artifact add --id R1 --title "Название" (--url URL | --path файл) [--note "…"]; убрать: advterm-artifact remove --id R1. Только итоговые, не больше 10 на сессию; повторный add с тем же --id обновляет запись.
- «В артефактах» для владельца — это список advterm-artifact, а не /artifacts Claude Code.
CTX
fi
# удалённый хост (ssh): событие уходит по обратному туннелю в HTTP-приёмник приложения
if [ -n "$ADVTERM_EVENTS_URL" ]; then
  curl -s -m 3 -X POST --data-binary @- "$ADVTERM_EVENTS_URL$ADVTERM_TERM_ID/\${1:-unknown}" >/dev/null 2>&1
  exit 0
fi
dir="\${ADVTERM_EVENTS_DIR:-$HOME/.advanced-terminal/events}"
mkdir -p "$dir" 2>/dev/null || exit 0
f="$dir/$(date +%s)_\${RANDOM}__\${ADVTERM_TERM_ID}__\${1:-unknown}.json"
cat > "$f.tmp" 2>/dev/null && mv "$f.tmp" "$f" 2>/dev/null
exit 0
`

/** Содержимое bin/advterm-ask: вопрос владельцу из сессии Claude — событие `question` через hook.sh */
export const ASK_SCRIPT_CONTENT = `#!/bin/bash
# Advanced Terminal: вопрос владельцу из сессии Claude Code (панель «Вопросы»).
#   advterm-ask add    --id Q1 --title "Коротко?" [--detail "Подробно…" | --detail-file f.md] [--options "да|нет|позже"]
#   advterm-ask update --id Q1 [--title …] [--detail … | --detail-file …] [--options …]
#   advterm-ask close  --id Q1 [--result "что решили"]
[ -n "$ADVTERM_TERM_ID" ] || { echo "advterm-ask: не в терминале Advanced Terminal" >&2; exit 1; }
op="$1"
[ $# -gt 0 ] && shift
id="" title="" detail="" options="" result=""
while [ $# -gt 0 ]; do
  case "$1" in
    --id) id="$2"; shift 2 ;;
    --title) title="$2"; shift 2 ;;
    --detail) detail="$2"; shift 2 ;;
    --detail-file) detail="$(cat "$2")" || exit 1; shift 2 ;;
    --options) options="$2"; shift 2 ;;
    --result) result="$2"; shift 2 ;;
    *) echo "advterm-ask: неизвестный аргумент: $1" >&2; exit 2 ;;
  esac
done
case "$op" in
  add|update|close) ;;
  *) echo "usage: advterm-ask add|update|close --id ID [--title T] [--detail D | --detail-file F] [--options a|b] [--result R]" >&2; exit 2 ;;
esac
case "$id" in ''|*[!A-Za-z0-9_.-]*) echo "advterm-ask: --id: буквы, цифры, _ . -" >&2; exit 2 ;; esac
[ "$op" = add ] && [ -z "$title" ] && { echo "advterm-ask: add: нужен --title" >&2; exit 2; }
b64() { printf '%s' "$1" | base64 | tr -d '\n'; }
# текстовые поля в base64 — JSON без экранирования; дальше тот же путь, что у событий hooks
printf '{"op":"%s","id":"%s","title":"%s","detail":"%s","options":"%s","result":"%s"}' \
  "$op" "$id" "$(b64 "$title")" "$(b64 "$detail")" "$(b64 "$options")" "$(b64 "$result")" \
  | "$(dirname "$0")/../hook.sh" question
`

/** Содержимое bin/advterm-artifact: итоговый отчёт/ссылка сессии — событие `artifact` через hook.sh */
export const ARTIFACT_SCRIPT_CONTENT = `#!/bin/bash
# Advanced Terminal: артефакт сессии Claude Code — итоговый отчёт или ссылка (окно «Артефакты»).
#   advterm-artifact add    --id R1 --title "Отчёт QA" (--url https://… | --path docs/report.md) [--note "…"]
#   advterm-artifact remove --id R1
[ -n "$ADVTERM_TERM_ID" ] || { echo "advterm-artifact: не в терминале Advanced Terminal" >&2; exit 1; }
op="$1"
[ $# -gt 0 ] && shift
id="" title="" url="" path="" note=""
while [ $# -gt 0 ]; do
  case "$1" in
    --id) id="$2"; shift 2 ;;
    --title) title="$2"; shift 2 ;;
    --url) url="$2"; shift 2 ;;
    --path) path="$2"; shift 2 ;;
    --note) note="$2"; shift 2 ;;
    *) echo "advterm-artifact: неизвестный аргумент: $1" >&2; exit 2 ;;
  esac
done
case "$op" in
  add|remove) ;;
  *) echo "usage: advterm-artifact add|remove --id ID [--title T] [--url U | --path P] [--note N]" >&2; exit 2 ;;
esac
case "$id" in ''|*[!A-Za-z0-9_.-]*) echo "advterm-artifact: --id: буквы, цифры, _ . -" >&2; exit 2 ;; esac
if [ "$op" = add ]; then
  [ -n "$title" ] || { echo "advterm-artifact: add: нужен --title" >&2; exit 2; }
  [ -n "$url" ] || [ -n "$path" ] || { echo "advterm-artifact: add: нужен --url или --path" >&2; exit 2; }
  case "$path" in ''|/*) ;; *) path="$PWD/$path" ;; esac
fi
b64() { printf '%s' "$1" | base64 | tr -d '\n'; }
printf '{"op":"%s","id":"%s","title":"%s","url":"%s","path":"%s","note":"%s"}' \
  "$op" "$id" "$(b64 "$title")" "$(b64 "$url")" "$(b64 "$path")" "$(b64 "$note")" \
  | "$(dirname "$0")/../hook.sh" artifact
`

interface HookCommand {
  type?: string
  command?: string
  [k: string]: unknown
}

interface HookGroup {
  matcher?: string
  hooks?: HookCommand[]
  [k: string]: unknown
}

export type SettingsJson = Record<string, unknown> & { hooks?: Record<string, HookGroup[]> }

function hasOurHook(groups: HookGroup[]): boolean {
  return groups.some(
    (g) =>
      Array.isArray(g.hooks) &&
      g.hooks.some((h) => typeof h.command === 'string' && h.command.includes(HOOK_MARKER))
  )
}

/** Идемпотентно добавляет хук scriptPath во все HOOK_EVENTS, не трогая чужие hooks. true — что-то изменилось */
export function mergeHooks(settings: SettingsJson, scriptPath: string): boolean {
  if (typeof settings.hooks !== 'object' || settings.hooks === null) settings.hooks = {}
  const hooks = settings.hooks
  let changed = false
  for (const event of HOOK_EVENTS) {
    if (!Array.isArray(hooks[event])) hooks[event] = []
    const groups = hooks[event]
    if (hasOurHook(groups)) continue
    const entry: HookGroup = {
      hooks: [{ type: 'command', command: `${scriptPath} ${event}` }]
    }
    if (event === 'PostToolUse') entry.matcher = '*'
    if (event === 'PreToolUse') entry.matcher = 'AskUserQuestion'
    groups.push(entry)
    changed = true
  }
  return changed
}

/** Разбор settings.json; пустая/отсутствующая строка — пустые настройки */
export function parseSettings(raw: string | null): SettingsJson {
  if (raw === null || !raw.trim()) return {}
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('settings.json имеет неожиданный формат')
  }
  return parsed as SettingsJson
}

/** Ставит наш хук в локальный ~/.claude/settings.json */
export function installHooks(): { ok: boolean; error?: string } {
  try {
    let raw: string | null = null
    try {
      raw = readFileSync(CLAUDE_SETTINGS, 'utf8')
    } catch {
      // файла нет — создадим
    }
    const settings = parseSettings(raw)
    const changed = mergeHooks(settings, HOOK_SCRIPT)

    if (changed) {
      // бэкап оригинала — один раз, перед первым нашим изменением
      if (raw !== null && !existsSync(BACKUP_PATH)) writeFileSync(BACKUP_PATH, raw)
      mkdirSync(dirname(CLAUDE_SETTINGS), { recursive: true })
      writeFileSync(CLAUDE_SETTINGS, JSON.stringify(settings, null, 2) + '\n')
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** true, если наш хук стоит на всех обязательных событиях */
export function hooksInstalled(): boolean {
  try {
    const settings = JSON.parse(readFileSync(CLAUDE_SETTINGS, 'utf8')) as SettingsJson
    const hooks = settings.hooks
    if (typeof hooks !== 'object' || hooks === null) return false
    return REQUIRED_EVENTS.every((ev) => Array.isArray(hooks[ev]) && hasOurHook(hooks[ev]))
  } catch {
    return false
  }
}
