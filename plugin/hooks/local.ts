// Local work (proposal factory-pipeline §5, piece 7): the decisions of `/dev`, `/deliver` and
// the write guard, pure and with no API of Claude Code, so they are tested alone. The hooks
// module (`register.tsx`) only translates: it reads the event, asks here, and acts.
//
// The module of hooks has no Node: paths are normalized by hand, without touching the disk. A
// link inside the worktree that points outside counts as inside: the guard is a railing against
// a slip, not a jail.

/** What `/dev` was asked. */
export type DevRequest =
  | { kind: 'open'; key: string; live: boolean }
  | { kind: 'close'; unclaim: boolean }
  | { kind: 'show' }
  | { kind: 'bad'; reason: string }

const KEY = /^[A-Z][A-Z0-9]{0,15}-[0-9]+$/

/** `/dev <key>`, `/dev <key> live`, `/dev close [--unclaim]`, `/dev` alone. */
export function parseDev(args: string): DevRequest {
  const words = args.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return { kind: 'show' }
  const [first, ...rest] = words
  if (first === 'close') {
    if (rest.length === 0) return { kind: 'close', unclaim: false }
    if (rest.length === 1 && rest[0] === '--unclaim') return { kind: 'close', unclaim: true }
    return { kind: 'bad', reason: 'usage: /dev close [--unclaim]' }
  }
  if (!first || !KEY.test(first)) return { kind: 'bad', reason: `not a delivery key: ${first ?? ''} (like CTX-3)` }
  if (rest.length === 0) return { kind: 'open', key: first, live: false }
  if (rest.length === 1 && rest[0] === 'live') return { kind: 'open', key: first, live: true }
  return { kind: 'bad', reason: 'usage: /dev <key> [live]' }
}

/** `/deliver <key>`: the key, or why not. */
export function parseDeliver(args: string): { key: string } | { bad: string } {
  const words = args.trim().split(/\s+/).filter(Boolean)
  if (words.length !== 1 || !KEY.test(words[0] ?? '')) return { bad: 'usage: /deliver <key> (like CTX-3)' }
  return { key: words[0] as string }
}

/** Absolute, with `.` and `..` resolved and no trailing slash. */
export function normalize(path: string, cwd: string): string {
  const absolute = path.startsWith('/') ? path : `${cwd}/${path}`
  const parts: string[] = []
  for (const part of absolute.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      parts.pop()
      continue
    }
    parts.push(part)
  }
  return '/' + parts.join('/')
}

/** Whether `path` is `tree` or inside it: by directory boundary, never by string prefix. */
export function inside(path: string, tree: string): boolean {
  const p = path.replace(/\/+$/, '')
  const t = tree.replace(/\/+$/, '')
  return p === t || p.startsWith(t + '/')
}

export type WriteRequest = {
  /** The path the tool call brings; relative to `cwd` if not absolute. */
  path: string
  cwd: string
  /** The worktree of the pinned delivery; `null` when none is pinned (then the guard says nothing). */
  worktree: string | null
  key?: string
  /** Also writable: Claude Code's own state (`~/.claude`) and `/tmp`. */
  alsoAllowed?: readonly string[]
  /** The home folder: its `.claude/settings*.json` and `.claude/hooks/` are never writable while pinned. */
  home?: string
}

/**
 * Whether `path` (normalized) is Claude Code's settings or hooks under `home`: writing them would
 * change what runs, the guard included, so they are refused while a delivery is pinned even though
 * the rest of `~/.claude` (memory, projects) stays writable.
 */
export function guardsItself(path: string, home: string | undefined): boolean {
  if (!home) return false
  const claude = normalize(`${home}/.claude`, '/')
  if (inside(path, `${claude}/hooks`)) return true
  const rest = path.startsWith(claude + '/') ? path.slice(claude.length + 1) : undefined
  return rest !== undefined && /^settings[^/]*\.json$/.test(rest)
}

/** The write guard: with a delivery pinned, a write goes only inside its worktree. */
export function decideWrite(r: WriteRequest): { allow: true } | { allow: false; reason: string } {
  if (r.worktree === null) return { allow: true }
  const path = normalize(r.path, r.cwd)
  const tree = normalize(r.worktree, r.cwd)
  if (guardsItself(path, r.home))
    return { allow: false, reason: `This session works the delivery ${r.key ?? ''}: Claude Code's settings and hooks (${path}) are not changed while it is pinned. End it with /dev close first.` }
  if (inside(path, tree)) return { allow: true }
  for (const extra of r.alsoAllowed ?? []) if (inside(path, normalize(extra, r.cwd))) return { allow: true }
  return {
    allow: false,
    reason:
      `This session works the delivery ${r.key ?? ''} in its worktree ${tree}. ${path} is outside it. ` +
      `Write the copy of that file that lives inside the worktree, or end the work with /dev close first.`,
  }
}

/** The block of ports of live mode (§5). */
export const PORTS = { first: 7400, last: 7499 } as const

/** The ports listening now, from `ss -Hltn` (`LISTEN 0 4096 127.0.0.1:7400 0.0.0.0:*`). */
export function listening(ss: string): Set<number> {
  const out = new Set<number>()
  for (const line of ss.split('\n')) {
    const local = line.trim().split(/\s+/)[3]
    const port = Number(local?.slice(local.lastIndexOf(':') + 1))
    if (Number.isInteger(port) && port > 0) out.add(port)
  }
  return out
}

/** The first free port of the block, or `undefined`. */
export function freePort(taken: ReadonlySet<number>): number | undefined {
  for (let p = PORTS.first; p <= PORTS.last; p++) if (!taken.has(p)) return p
  return undefined
}

/** The parts of `benkei.target.json` local work reads (contracts/executor, schemas/target.json). */
export type TargetFile = {
  suite: string
  dev?: { command: string; port: number }
  modules: { name: string; paths: string[]; test: string }[]
}

export function readTargetFile(text: string): TargetFile | undefined {
  try {
    const f = JSON.parse(text)
    if (typeof f?.suite !== 'string' || !Array.isArray(f?.modules)) return undefined
    const dev =
      f.dev && typeof f.dev.command === 'string' && Number.isInteger(f.dev.port)
        ? { command: f.dev.command as string, port: f.dev.port as number }
        : undefined
    const modules = (f.modules as unknown[]).flatMap(m => {
      const o = m as { name?: unknown; paths?: unknown; test?: unknown }
      return typeof o.name === 'string' && Array.isArray(o.paths) && typeof o.test === 'string'
        ? [{ name: o.name, paths: o.paths.filter((p): p is string => typeof p === 'string'), test: o.test }]
        : []
    })
    return { suite: f.suite, dev, modules }
  } catch {
    return undefined
  }
}

/** Whether a changed file falls in a path of a module (a path ending in `/` is a whole folder). */
function inPath(file: string, path: string): boolean {
  return path.endsWith('/') ? file.startsWith(path) : file === path || file.startsWith(path + '/')
}

/** The modules whose paths the changed files touch, in the order of the file. */
export function touched(files: readonly string[], modules: TargetFile['modules']): TargetFile['modules'] {
  return modules.filter(m => files.some(f => m.paths.some(p => inPath(f, p))))
}

/** Where the worktree of a delivery goes, under the root of the repository (§5: `worktrees/<key>`). */
export function worktreeOf(root: string, key: string): string {
  return `${root.replace(/\/+$/, '')}/worktrees/${key}`
}

/**
 * How the worktree of a delivery is made: on the local `task/<task>` if there is one, else from
 * `origin/task/<task>` if the executor pushed it, else a new branch from the integration branch
 * (or the default one while the integration branch does not exist).
 */
export function worktreePlan(o: {
  worktree: string
  branch: string
  hasLocal: boolean
  hasRemote: boolean
  hasIntegration: boolean
  integration: string
  defaultBranch: string
}): { argv: string[]; from: string } {
  if (o.hasLocal) return { argv: ['git', 'worktree', 'add', o.worktree, o.branch], from: o.branch }
  const from = o.hasRemote ? `origin/${o.branch}` : o.hasIntegration ? `origin/${o.integration}` : `origin/${o.defaultBranch}`
  return { argv: ['git', 'worktree', 'add', '--no-track', '-b', o.branch, o.worktree, from], from }
}

// ── The railing on Bash ─────────────────────────────────────────────────────

/** A word of a command line, or an operator that ends a command (`;`, `&&`, `||`, `|`, `&`, newline) or redirects. */
type Token = { kind: 'word'; text: string } | { kind: 'end' } | { kind: 'redirect'; op: string }

/**
 * The words of a shell line, quotes removed, with its operators. Best effort: it does not expand
 * variables (but `~`, `$HOME` and `${HOME}`) and does not look inside `$(…)` or `\`…\``.
 */
export function tokenize(line: string, home = ''): Token[] {
  const out: Token[] = []
  let word = ''
  let has = false
  const heredocs: string[] = []
  const push = () => {
    if (has) out.push({ kind: 'word', text: word })
    word = ''
    has = false
  }
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string
    const two = line.slice(i, i + 2)
    if (c === "'") {
      const end = line.indexOf("'", i + 1)
      word += line.slice(i + 1, end < 0 ? line.length : end)
      has = true
      i = end < 0 ? line.length : end
    } else if (c === '"') {
      let j = i + 1
      while (j < line.length && line[j] !== '"') {
        if (line[j] === '\\' && j + 1 < line.length) j++
        word += line[j]
        j++
      }
      has = true
      i = j
    } else if (c === '\\' && i + 1 < line.length) {
      word += line[i + 1]
      has = true
      i++
    } else if (c === ' ' || c === '\t') {
      push()
    } else if (c === '\n' && heredocs.length > 0) {
      // The bodies of the here-documents of this line are text, not commands.
      push()
      out.push({ kind: 'end' })
      let at = i + 1
      for (const delimiter of heredocs) {
        for (;;) {
          const next = line.indexOf('\n', at)
          const body = line.slice(at, next < 0 ? line.length : next)
          at = next < 0 ? line.length : next + 1
          if (body.replace(/^\t+/, '') === delimiter || next < 0) break
        }
      }
      heredocs.length = 0
      i = at - 1
    } else if (c === '\n' || c === ';' || c === '(' || c === ')' || c === '|' || (c === '&' && line[i + 1] !== '>')) {
      push()
      out.push({ kind: 'end' })
      if (two === '&&' || two === '||' || two === '|&') i++
    } else if (c === '>' || (c === '&' && line[i + 1] === '>') || (/[0-9]/.test(c) && !has && /^[0-9]+>/.test(line.slice(i)))) {
      push()
      const m = /^([0-9]*|&)>(>|\|)?(&[0-9-]?)?/.exec(line.slice(i))
      const op = m ? m[0] : '>'
      out.push({ kind: 'redirect', op })
      i += op.length - 1
    } else if (two === '<<' && line[i + 2] !== '<') {
      push()
      const m = /^<<-?\s*(['"]?)([^\s'";&|<>()]+)\1/.exec(line.slice(i))
      if (m) {
        heredocs.push(m[2] as string)
        i += m[0].length - 1
      } else i++
    } else if (c === '<') {
      push()
      out.push({ kind: 'redirect', op: '<' })
    } else {
      word += c
      has = true
    }
  }
  push()
  const expand = (w: string) =>
    home ? w.replace(/^~(?=\/|$)/, home).replace(/^\$HOME(?=\/|$)/, home).replace(/^\$\{HOME\}(?=\/|$)/, home) : w
  return out.map(t => (t.kind === 'word' ? { kind: 'word', text: expand(t.text) } : t))
}

/** The words after the options (`-x`, `--x`, and everything after `--` counts as a word). */
function operands(args: readonly string[]): string[] {
  const out: string[] = []
  let rest = false
  for (const a of args) {
    if (rest || !a.startsWith('-') || a === '-') out.push(a)
    else if (a === '--') rest = true
  }
  return out
}

/** git subcommands that only read: allowed in any folder. */
const GIT_READS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'grep', 'describe', 'cat-file', 'shortlog', 'reflog', 'merge-base', 'for-each-ref', 'show-ref', 'help', 'version'])

/** Where one command writes, as far as its words say; `cwd` is where it runs. */
function writes(words: readonly string[], cwd: string): { paths: string[]; gitIn?: string } {
  const [cmd, ...args] = words
  switch (cmd) {
    case 'tee':
      return { paths: operands(args) }
    case 'cp':
    case 'mv':
    case 'install':
    case 'ln':
    case 'rsync': {
      const t = args.findIndex(a => a === '-t' || a === '--target-directory')
      if (t >= 0 && args[t + 1]) return { paths: [args[t + 1] as string] }
      const eq = args.find(a => a.startsWith('--target-directory='))
      if (eq) return { paths: [eq.slice('--target-directory='.length)] }
      const ops = operands(args)
      return { paths: ops.length >= 2 ? [ops[ops.length - 1] as string] : [] }
    }
    case 'rm':
    case 'rmdir':
    case 'touch':
    case 'mkdir':
    case 'truncate':
      return { paths: operands(args).filter(a => !/^[0-9]+[KMG]?$/.test(a)) }
    case 'sed': {
      if (!args.some(a => a === '-i' || a.startsWith('-i') || a === '--in-place' || a.startsWith('--in-place=') || /^-[a-zA-Z]*i/.test(a))) return { paths: [] }
      const scripted = args.some(a => a === '-e' || a === '-f' || a === '--expression' || a === '--file')
      const ops: string[] = []
      for (let i = 0; i < args.length; i++) {
        const a = args[i] as string
        if (a === '-e' || a === '-f' || a === '--expression' || a === '--file') i++
        else if (!a.startsWith('-')) ops.push(a)
      }
      return { paths: scripted ? ops : ops.slice(1) }
    }
    case 'git': {
      let dir = cwd
      let i = 0
      while (i < args.length && (args[i] as string).startsWith('-')) {
        const a = args[i] as string
        if (a === '-C' && args[i + 1] !== undefined) {
          dir = normalize(args[i + 1] as string, dir)
          i += 2
        } else if (a === '-c' || a === '--git-dir' || a === '--work-tree') i += 2
        else i++
      }
      const sub = args[i]
      return { paths: [], gitIn: sub === undefined || GIT_READS.has(sub) ? undefined : dir }
    }
    default:
      return { paths: [] }
  }
}

export type BashRequest = {
  command: string
  cwd: string
  worktree: string | null
  key?: string
  alsoAllowed?: readonly string[]
  home?: string
}

/**
 * The railing on Bash while a delivery is pinned: a command that, as far as its words say, writes
 * outside the worktree is refused — a redirection (`>`, `>>`, `&>`) to a file outside, `tee`,
 * `sed -i`, `cp`/`mv`/`install`/`ln`/`rsync` to a target outside, `rm`/`touch`/`mkdir`/`truncate`
 * outside, and a git that changes something (`commit`, `push`, `checkout`…) in a repository
 * outside (`git -C <outside>`, or after `cd <outside>`). `cd` is followed through the line. It is a
 * railing against a slip, not a jail: a variable, a `$(…)`, a script or another program that
 * writes is not seen.
 */
export function decideBash(r: BashRequest): { allow: true } | { allow: false; reason: string } {
  if (r.worktree === null) return { allow: true }
  const write = (path: string, cwd: string) => decideWrite({ path, cwd, worktree: r.worktree, key: r.key, alsoAllowed: r.alsoAllowed, home: r.home })
  const tree = normalize(r.worktree, r.cwd)
  let cwd = r.cwd
  let words: string[] = []
  let pending: string | undefined
  const tokens = [...tokenize(r.command, r.home), { kind: 'end' } as Token]
  for (const t of tokens) {
    if (t.kind === 'redirect') {
      pending = t.op
      continue
    }
    if (t.kind === 'word') {
      if (pending !== undefined) {
        const op = pending
        pending = undefined
        // `<` reads; `>&2`, `2>&1` and the devices write nowhere that counts.
        if (op === '<' || /&[0-9-]?$/.test(op) || /^\/dev\/(null|stdout|stderr|tty|fd\/[0-9]+)$/.test(t.text)) continue
        const v = write(t.text, cwd)
        if (!v.allow) return v
        continue
      }
      words.push(t.text)
      continue
    }
    // The end of one command.
    pending = undefined
    if (words[0] === 'cd' || words[0] === 'pushd') {
      const to = operands(words.slice(1))[0]
      if (to === undefined) cwd = r.home ? normalize(r.home, '/') : cwd
      else if (to !== '-') cwd = normalize(to, cwd)
    } else if (words.length > 0) {
      // `sudo`, `env`, `command`, `nohup`, `time` in front change nothing of where it writes.
      let i = 0
      while (i < words.length && ['sudo', 'env', 'command', 'nohup', 'time', 'xargs'].includes(words[i] as string)) i++
      while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] as string)) i++
      const w = writes(words.slice(i), cwd)
      for (const p of w.paths) {
        const v = write(p, cwd)
        if (!v.allow) return v
      }
      if (w.gitIn !== undefined && !inside(w.gitIn, tree))
        return {
          allow: false,
          reason: `This session works the delivery ${r.key ?? ''} in its worktree ${tree}. That git changes the repository at ${w.gitIn}, outside it. Run it inside the worktree (cd ${tree}), or end the work with /dev close first.`,
        }
    }
    words = []
  }
  return { allow: true }
}
