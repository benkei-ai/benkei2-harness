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
    expect((await ui.find({ type: 'Text', text: /Conectado/ }))?.text).toBe('● Conectado')
    expect((await ui.find({ type: 'Text', text: /claude/ }))?.text).toBe('claude (agente externo)')
    expect((await ui.find({ type: 'Text', text: /Northwind/ }))?.text).toBe('Northwind S.L.')
    expect((await ui.find({ type: 'Text', text: /^factory$/ }))?.text).toBe('factory')
    expect((await ui.find({ type: 'Text', text: /Acme/ }))?.text).toBe('Acme S.A.')
    await ui.unmount()
  }
})

test('the app in use gets its own card, and the pane shows how full the context is', async ($, on) => {
  on('command.register', () => ({ value: { command: 'panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, tokens: 84000, percent: 42 }, rateLimits: [] } }) as never)
  on('process.run', (_, e) => {
    const args = e.argv.slice(1, -1)
    if (args[0] === 'whoami')
      return ok({ actor: { id: 'a1', kind: 'external_agent' }, company: 'c1', department: 'd1', roles: ['finance.accountant'], readOnly: false, app: 'finance', names: { agent: 'claude', company: 'Northwind S.L.', department: 'General' }, supervisors: [{ id: 'p1', name: 'Jane Roe' }] })
    if (args[0] === 'id' && args.length === 2) return fail('benkei: no identity is selected')
    if (args[0] === 'task' && args[1] === 'list') return ok({ tasks: [{ id: 't-1', app: 'finance' }, { id: 't-2', app: 'finance' }] })
    return fail('unknown')
  })

  await $.command.run({ command: 'panel', args: '' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /App en uso/ }))?.text).toBe('▶ App en uso')
  expect((await ui.find({ type: 'Text', text: /tareas$/ }))?.text).toBe('2 tareas')
  expect((await ui.find({ type: 'Text', text: /^finance$/ }))?.text).toBe('finance')
  expect((await ui.find({ type: 'Text', text: /Jane Roe/ }))?.text).toBe('Jane Roe')
  expect((await ui.find({ type: 'Text', text: /42%/ }))?.text).toBe(`${'█'.repeat(8)}${'░'.repeat(12)} 42%`)
  expect((await ui.find({ type: 'Text', text: /84k de 200k/ }))).toBeTruthy()
  await ui.unmount()
})

test('with the server down the pane says why', async ($, on) => {
  on('command.register', () => ({ value: { command: 'panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.run', () => fail('benkei: cannot reach the gate at http://127.0.0.1:7300'))

  await $.command.run({ command: 'panel', args: '' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Sin conexión/ }))?.text).toBe('✗ Sin conexión')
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
