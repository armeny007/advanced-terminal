// Ссылки из терминала — в обычный профиль Chrome, в новом окне. Без своего обработчика
// xterm делает window.open, и Electron открывает своё окно Chromium с пустым профилем.
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { shell } from 'electron'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

export function openInChrome(url: string): void {
  // только веб-ссылки: текст терминала не должен открывать файлы и программы
  if (!/^https?:\/\//i.test(url)) return
  if (!existsSync(CHROME)) {
    void shell.openExternal(url)
    return
  }
  // у запущенного Chrome этот процесс передаёт ссылку основному и сразу выходит
  const p = spawn(CHROME, ['--profile-directory=Default', '--new-window', url], { detached: true, stdio: 'ignore' })
  p.on('error', () => void shell.openExternal(url))
  p.unref()
}
