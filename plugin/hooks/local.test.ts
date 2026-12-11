import { expect, test } from 'claude-code/testing'

import { decideBash, decideWrite, freePort, listening, parseDeliver, parseDev, readTargetFile, touched, worktreeOf, worktreePlan } from './local'

test('what /dev and /deliver are asked', async () => {
  expect(parseDev('')).toEqual({ kind: 'show' })
  expect(parseDev('CTX-3')).toEqual({ kind: 'open', key: 'CTX-3', live: false })
  expect(parseDev(' CTX-3  live ')).toEqual({ kind: 'open', key: 'CTX-3', live: true })
  expect(parseDev('close')).toEqual({ kind: 'close', unclaim: false })
  expect(parseDev('close --unclaim')).toEqual({ kind: 'close', unclaim: true })
  expect(parseDev('ctx-3').kind).toBe('bad')
  expect(parseDev('CTX-3 later').kind).toBe('bad')
  expect(parseDeliver('CTX-3')).toEqual({ key: 'CTX-3' })
  expect('bad' in parseDeliver('')).toBe(true)
})

test('the write guard keeps writes inside the worktree of the pinned delivery', async () => {
  const tree = '/repo/worktrees/CTX-1'
  const at = (path: string) => decideWrite({ path, cwd: '/repo', worktree: tree, key: 'CTX-1', alsoAllowed: ['/home/a/.claude', '/tmp'] })
  expect(at('/repo/worktrees/CTX-1/site/home/index.html').allow).toBe(true)
  expect(at('worktrees/CTX-1/a.rs').allow).toBe(true)
  expect(at('/tmp/x').allow).toBe(true)
  expect(at('/home/a/.claude/projects/m.md').allow).toBe(true)
  // The neighbour's worktree shares the prefix, not the folder.
  expect(at('/repo/worktrees/CTX-10/a.rs').allow).toBe(false)
  expect(at('/repo/site/home/index.html').allow).toBe(false)
  expect(at('/repo/worktrees/CTX-1/../../site/x').allow).toBe(false)
  const refused = at('/repo/x.rs')
  expect(!refused.allow && refused.reason.includes('/repo/worktrees/CTX-1')).toBe(true)
  // Nothing pinned: the guard says nothing.
  expect(decideWrite({ path: '/anywhere', cwd: '/', worktree: null }).allow).toBe(true)
})

test('a free port of the block, the modules a change touches, and the worktree', async () => {
  const ss = 'LISTEN 0 4096 127.0.0.1:7400 0.0.0.0:*\nLISTEN 0 511 [::]:7401 [::]:*\nLISTEN 0 4096 0.0.0.0:5442 0.0.0.0:*\n'
  expect([...listening(ss)].sort()).toEqual([5442, 7400, 7401])
  expect(freePort(listening(ss))).toBe(7402)
  const file = readTargetFile('{"suite":"true","dev":{"command":"bun dev","port":3000},"modules":[{"name":"home","paths":["site/home/"],"test":"t1"},{"name":"about","paths":["site/about.html"],"test":"t2"}]}')
  expect(file?.dev).toEqual({ command: 'bun dev', port: 3000 })
  expect(readTargetFile('nope')).toBe(undefined)
  expect(touched(['site/home/a.html', 'README.md'], file?.modules ?? []).map(m => m.name)).toEqual(['home'])
  expect(touched(['site/about.html'], file?.modules ?? []).map(m => m.name)).toEqual(['about'])
  expect(worktreeOf('/repo/', 'CTX-1')).toBe('/repo/worktrees/CTX-1')
  const plan = (hasLocal: boolean, hasRemote: boolean, hasIntegration: boolean) =>
    worktreePlan({ worktree: '/w', branch: 'task/t-1', hasLocal, hasRemote, hasIntegration, integration: 'release/next', defaultBranch: 'main' }).from
  expect(plan(true, true, true)).toBe('task/t-1')
  expect(plan(false, true, true)).toBe('origin/task/t-1')
  expect(plan(false, false, true)).toBe('origin/release/next')
  expect(plan(false, false, false)).toBe('origin/main')
})

test('while pinned, Claude Code settings and hooks are not writable, the rest of ~/.claude is', async () => {
  const at = (path: string) => decideWrite({ path, cwd: '/repo', worktree: '/repo/worktrees/CTX-1', key: 'CTX-1', alsoAllowed: ['/home/a/.claude', '/tmp'], home: '/home/a' })
  expect(at('/home/a/.claude/projects/m.md').allow).toBe(true)
  expect(at('/home/a/.claude/settings.json').allow).toBe(false)
  expect(at('/home/a/.claude/settings.local.json').allow).toBe(false)
  expect(at('/home/a/.claude/hooks/guard.sh').allow).toBe(false)
  expect(at('/home/a/.claude/projects/../settings.json').allow).toBe(false)
})

test('the railing on Bash: what a command line writes outside the worktree is refused', async () => {
  const tree = '/repo/worktrees/CTX-1'
  const ok = (command: string, cwd = '/repo') =>
    decideBash({ command, cwd, worktree: tree, key: 'CTX-1', alsoAllowed: ['/home/a/.claude', '/tmp'], home: '/home/a' }).allow
  // Allowed: reads, writes inside, /tmp, the devices, here-document bodies.
  for (const c of [
    'ls -la /repo',
    'cat /repo/README.md | grep x > worktrees/CTX-1/out.txt',
    'cd worktrees/CTX-1 && echo hi > a.txt && git commit -am x',
    'echo x 2>&1 >/dev/null; echo y >&2',
    'sed -n 1,5p /repo/a.rs',
    'cp /repo/a.rs worktrees/CTX-1/a.rs',
    'git -C /repo log --oneline -3',
    'git status',
    'echo ok > /tmp/x',
    "cat > worktrees/CTX-1/f <<'EOF'\nrm -rf /repo\necho > /etc/x\nEOF",
    'bun test',
  ])
    expect([c, ok(c)]).toEqual([c, true])
  // Refused: each form of a write outside.
  for (const c of [
    'echo x > /repo/a.txt',
    'echo x >> ../x',
    'echo x &> /repo/log',
    'printf x | tee -a /repo/a.txt',
    "sed -i 's/a/b/' /repo/a.rs",
    'sed -i.bak -e s/a/b/ /repo/a.rs',
    'cp worktrees/CTX-1/a.rs /repo/a.rs',
    'mv a b /repo/site/',
    'cp -t /repo/x worktrees/CTX-1/a',
    'rm -rf /repo/site',
    'touch /repo/x',
    'git -C /repo commit -am x',
    'git commit -am x',
    'cd worktrees/CTX-1 && cd /repo && echo > a',
    'cd /repo/worktrees/CTX-1; cd ..; git push origin main',
    'echo x > ~/.claude/settings.json',
    'echo x > "$HOME/.bashrc"',
    'sudo tee /etc/hosts',
    'echo x > /repo/worktrees/CTX-10/a',
  ])
    expect([c, ok(c, '/repo/worktrees/CTX-1')]).toEqual([c, c.startsWith('git commit') ? true : false])
  // A plain git that changes the repository runs in the session's folder: outside, refused.
  expect(ok('git commit -am x')).toBe(false)
  const said = decideBash({ command: 'echo > /repo/a', cwd: '/repo', worktree: tree, key: 'CTX-1' })
  expect(!said.allow && said.reason.includes(tree)).toBe(true)
  // Nothing pinned: the railing says nothing.
  expect(decideBash({ command: 'rm -rf /repo', cwd: '/', worktree: null }).allow).toBe(true)
})
