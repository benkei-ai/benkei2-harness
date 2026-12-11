import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'benkei',
  component: 'Pane',
  requestId: 'benkei',
  props: {
    title: 'Benkei',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const IDS: Record<string, string> = { a1: 'claude', c1: 'Northwind S.L.', d1: 'General', i1: 'Acme S.A.' }

const ok = (output: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify({ output }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const fail = (stderr: string) => ({ value: { exitCode: 2, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })

type El = { type: string; props?: Record<string, unknown>; children?: unknown[] }

/**
 * A rough terminal drawing of what the hook built: a column Box stacks its children, a row Box
 * sets them side by side (`space-between` pushed to the Box's width), a Text joins its strings.
 * It does not wrap: a line longer than the pane shows up as one.
 */
function draw(node: unknown, width: number): string[] {
  if (node === null || node === undefined || node === false || node === true) return []
  if (typeof node === 'string' || typeof node === 'number') return String(node).split('\n')
  if (Array.isArray(node)) return node.flatMap(n => draw(n, width))
  const el = node as El
  const kids = (el.children ?? []) as unknown[]
  if (el.type === 'Text') return textOf(el).split('\n')
  const p = el.props ?? {}
  const w = typeof p.width === 'number' ? p.width : width
  const padX = Number(p.paddingX ?? 0) + Number(p.paddingLeft ?? 0)
  const padY = Number(p.paddingY ?? 0)
  const inner = w - padX
  let lines: string[]
  if (p.flexDirection === 'row' && p.flexWrap === 'wrap') {
    // Packed into lines as wide as the Box, as the terminal wraps a row of tags.
    const gap = Number(p.columnGap ?? 0)
    lines = ['']
    for (const piece of kids.map(k => draw(k, inner).join(''))) {
      const last = lines[lines.length - 1]!
      if (last === '') lines[lines.length - 1] = piece
      else if (last.length + gap + piece.length <= inner) lines[lines.length - 1] = last + ' '.repeat(gap) + piece
      else lines.push(piece)
    }
  } else if (p.flexDirection === 'row') {
    const cols = kids.map(k => draw(k, inner)).filter(c => c.length > 0)
    const colWidths = cols.map((c, i) => {
      const k = kids.filter(x => draw(x, inner).length > 0)[i] as El | undefined
      const fixed = typeof k?.props?.width === 'number' ? (k.props.width as number) : undefined
      return fixed ?? Math.max(...c.map(l => l.length))
    })
    const gap = Number(p.columnGap ?? 0)
    const height = Math.max(0, ...cols.map(c => c.length))
    lines = Array.from({ length: height }, (_, r) => {
      const parts = cols.map((c, i) => (c[r] ?? '').padEnd(colWidths[i]!))
      if (p.justifyContent === 'space-between' && parts.length === 2) {
        const room = Math.max(1, inner - parts[0]!.length - parts[1]!.trimEnd().length)
        return parts[0] + ' '.repeat(room) + parts[1]!.trimEnd()
      }
      return parts.join(' '.repeat(gap)).trimEnd()
    })
  } else {
    lines = kids.flatMap(k => draw(k, inner))
  }
  const blank = Array.from({ length: padY }, () => '')
  return [...blank, ...lines.map(l => ' '.repeat(padX) + l), ...blank]
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node && typeof node === 'object') return ((node as El).children ?? []).map(textOf).join('')
  return ''
}

test('the pane names who, the company, the app and the identity', async ($, on) => {
  on('command.register', () => ({ value: { command: 'panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.run', (_, e) => {
    const args = e.argv.slice(1, -1)
    if (args[0] === 'whoami')
      return ok({ actor: { id: 'a1', kind: 'external_agent' }, company: 'c1', department: 'd1', roles: ['factory.developer'], readOnly: false, app: 'factory' })
    if (args[0] === 'id' && args.length === 2) return ok({ identity: { id: 'i1', name: IDS.i1 } })
    if (args[0] === 'id') return ok({ identity: { id: args[2], name: IDS[args[2] ?? ''] } })
    return fail('unknown')
  })

  await $.command.run({ command: 'panel', args: '' } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /conectado/ }))?.text).toBe('● conectado')
    expect((await ui.find({ type: 'Text', text: /BENKEI/ }))?.text).toBe('▌ BENKEI · Claude Code')
    // The company and the department, with the space between them (it read "DepartamentoGeneral").
    expect((await ui.find({ type: 'Text', text: /Northwind/ }))?.text).toBe('Northwind S.L. › General')
    expect((await ui.find({ type: 'Text', text: /^\d\d:\d\d:\d\d$/ }))).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /^claude$/ }))?.text).toBe('claude')
    expect((await ui.find({ type: 'Text', text: /^ externo $/ }))?.props.color).toBe('#b9a7f5')
    expect((await ui.find({ type: 'Text', text: /^▶ factory$/ }))?.props.color).toBe('#d97757')
    expect((await ui.find({ type: 'Text', text: /Acme/ }))?.text).toBe('Acme S.A.')
    await ui.unmount()
  }
})

test('the pane is drawn in sections: agent, roles grouped by domain, the app in use and the context', async ($, on) => {
  on('command.register', () => ({ value: { command: 'panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, tokens: 84000, percent: 42 }, rateLimits: [] } }) as never)
  const roles = ['ai.user', 'factory.developer', 'laboratory.technical', 'finance.accountant', 'purchasing.buyer', 'sales.attendant', 'inbox.operator', 'transport.traffic', 'audit.reader']
  on('process.run', (_, e) => {
    const args = e.argv.slice(1, -1)
    if (args[0] === 'whoami')
      return ok({ actor: { id: 'a1', kind: 'external_agent' }, company: 'c1', department: 'd1', roles, readOnly: false, app: 'finance', names: { agent: 'claude', company: 'Northwind S.L.', department: 'General' }, supervisors: [{ id: 'p1', name: 'Jane Roe' }] })
    if (args[0] === 'id' && args.length === 2) return fail('benkei: no identity is selected')
    if (args[0] === 'task' && args[1] === 'list') return ok({ tasks: [{ id: 't-1', app: 'finance' }, { id: 't-2', app: 'finance' }] })
    return fail('unknown')
  })

  await $.command.run({ command: 'panel', args: '' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const title of ['AGENTE', 'ROLES · 9', 'APP EN USO']) expect((await ui.find({ type: 'Text', text: title }))?.text).toBe(title)

  expect((await ui.find({ type: 'Text', text: /Jane Roe/ }))?.text).toBe('Jane Roe')
  expect((await ui.find({ type: 'Text', text: /^lee/ }))?.text).toBe('lee · escribe')
  expect((await ui.find({ type: 'Text', text: /^escribe$/ }))?.props.color).toBe('#e3a33a')

  // One row per domain, and an unknown prefix in a neutral row of its own.
  const tag = async (role: string) => (await ui.find({ type: 'Text', text: ` ${role} ` }))?.props
  expect((await tag('ai.user'))?.color).toBe('#79b8ff')
  expect((await tag('laboratory.technical'))?.backgroundColor).toBe('#1d2b3a')
  expect((await tag('finance.accountant'))?.color).toBe('#56d4a0')
  expect((await tag('sales.attendant'))?.backgroundColor).toBe('#1c2e26')
  expect((await tag('inbox.operator'))?.color).toBe('#f0a77b')
  expect((await tag('transport.traffic'))?.backgroundColor).toBe('#33261c')
  expect((await tag('audit.reader'))?.color).toBe('#c9d1d9')
  const rows = (await ui.findAll({ type: 'Box' })).filter(b => b.props.flexWrap === 'wrap' && b.children.length > 0 && textOf(b.children).includes('.'))
  expect(rows.map(r => textOf(r.children).trim())).toEqual([
    'ai.user  factory.developer  laboratory.technical',
    'finance.accountant  purchasing.buyer  sales.attendant',
    'inbox.operator  transport.traffic',
    'audit.reader',
  ])

  expect((await ui.find({ type: 'Text', text: /^▶ finance$/ }))?.props.color).toBe('#d97757')
  const none = await ui.find({ type: 'Text', text: '⚠ ninguna' })
  expect(none?.props.color).toBe('#e3a33a')
  expect((await ui.find({ type: 'Text', text: /tareas$/ }))?.text).toBe('2 tareas')

  expect((await ui.find({ type: 'Text', text: /^42%$/ }))?.props.color).toBe('#3fb950')
  const bar = await ui.find({ type: 'Text', text: /^━+$/ })
  expect(bar?.text).toBe('━'.repeat(40))
  expect(textOf((bar?.children ?? [])[0])).toBe('━'.repeat(17))
  expect((await ui.find({ type: 'Text', text: /84k de 200k/ }))?.text).toBe('84k de 200k tokens')

  const drawn = draw(await ui.drawn(), 40)
  ;(globalThis as { console?: { log: (s: string) => void } }).console?.log(`\n${drawn.join('\n')}\n`)
  for (const line of drawn) expect(line.length <= 40, `wider than the pane: «${line}»`).toBe(true)
  await ui.unmount()
})

test('without an app the section stays off, and an unmeasured context is a grey track', async ($, on) => {
  on('command.register', () => ({ value: { command: 'panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [] } }) as never)
  on('process.run', (_, e) => {
    const args = e.argv.slice(1, -1)
    if (args[0] === 'whoami')
      return ok({ actor: { id: 'a1', kind: 'external_agent' }, company: 'c1', roles: [], readOnly: true, names: { agent: 'claude', company: 'Northwind S.L.' } })
    if (args[0] === 'id' && args.length === 2) return fail('benkei: no identity is selected')
    return fail('unknown')
  })

  await $.command.run({ command: 'panel', args: '' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Northwind/ }))?.text).toBe('Northwind S.L.')
  expect((await ui.find({ type: 'Text', text: /benkei app use/ }))?.props.color).toBe('#6e7681')
  expect(await ui.find({ type: 'Text', text: /^▶/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '⚠ ninguna' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: 'ROLES · 0' }))?.text).toBe('ROLES · 0')
  expect((await ui.find({ type: 'Text', text: /^lee/ }))?.text).toBe('lee')
  expect((await ui.find({ type: 'Text', text: 'sin medir' }))).toBeTruthy()
  const track = await ui.find({ type: 'Text', text: /^━+$/ })
  expect(textOf((track?.children ?? [])[0])).toBe('')
  expect(textOf((track?.children ?? [])[1])).toBe('━'.repeat(40))
  await ui.unmount()
})

test('with the server down the pane says why', async ($, on) => {
  on('command.register', () => ({ value: { command: 'panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.run', () => fail('benkei: cannot reach the gate at http://127.0.0.1:7300'))

  await $.command.run({ command: 'panel', args: '' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /sin conexión/ }))?.props.color).toBe('#f85149')
  expect((await ui.find({ type: 'Text', text: 'SIN CONEXIÓN' }))).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /cannot reach/ }))?.text).toBe('cannot reach the gate at http://127.0.0.1:7300')
  await ui.unmount()
})

test('the system prompt says who the key is, after the pane learned it', async ($, on) => {
  on('command.register', () => ({ value: { command: 'panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.run', (_, e) => {
    const args = e.argv.slice(1, -1)
    if (args[0] === 'whoami')
      return ok({ actor: { id: 'a1', kind: 'external_agent' }, company: 'c1', department: 'd1', roles: ['factory.developer'], readOnly: false, names: { agent: 'claude', company: 'Northwind S.L.', department: 'General' }, supervisors: [{ id: 'p1', name: 'Jane Roe' }] })
    if (args[0] === 'id' && args.length === 2) return fail('benkei: no identity is selected')
    if (args[0] === 'id') return ok({ identity: { id: args[2], name: IDS[args[2] ?? ''] } })
    return fail('unknown')
  })

  on('prompt.compose', () => ({ sections: [{ id: 'engine', text: '…', scope: 'shared' as const }] }))

  await $.command.run({ command: 'panel', args: '' } as never)
  const who = (await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] })).sections.find(s => s.id === 'benkei:who')

  expect(who?.scope).toBe('session')
  expect(who?.text).toContain('benkei whoami --json')
  expect(who?.text).toContain('agent claude (external_agent) of the company Northwind S.L., department General')
  expect(who?.text).toContain('selected identity none')
  expect(who?.text).toContain('its supervisor Jane Roe')
})
