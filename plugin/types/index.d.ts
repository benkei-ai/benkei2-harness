/** One named thing of the tenant: its id and, when the gate gave it, its name. */
export type Named = { id: string; name?: string }

/** What the pane shows: the last answer of `benkei whoami`, or why there is none. */
export type View =
  | { kind: 'none' }
  | { kind: 'down'; reason: string; at: string }
  | {
      kind: 'up'
      at: string
      actor: Named & { kind: string }
      company: Named
      department?: Named
      roles: string[]
      readOnly: boolean
      app?: string
      identity?: Named
      /** The people who answer for the agent (whoami supervisors, cli 2026-12-11). */
      supervisors?: Named[]
      /** How many pending tasks of the app in use this key lists (tasks I54): `3`, or `50+` past one page. */
      pending?: string
    }

/**
 * The delivery this session works locally (`/dev <key>`, factory-pipeline §5): the write guard
 * keeps every write inside its worktree while it is pinned.
 */
export type Pin =
  | { kind: 'none' }
  | {
      kind: 'pinned'
      /** `CTX-3`. */
      key: string
      /** The engine task of the delivery: the branch is `task/<task>`. */
      task: string
      worktree: string
      branch: string
      mode: 'worker' | 'live'
      /** Whether the executor serves the target (then `/deliver` pushes the task branch). */
      executor: boolean
      integration: string
      defaultBranch: string
      /** `Building · coding`, as `deliveries-state` last said. */
      state?: string
      /** The dev server of live mode, while it runs. */
      port?: number
      url?: string
    }

/** How full the context window of this session is, as the status line reads it. */
export type Usage = { percent?: number; tokens?: number; window?: number }

declare module 'claude-code' {
  interface PluginState {
    benkei: { view: Shaped<View>; pin: Shaped<Pin>; usage: Shaped<Usage> }
  }
}
