#!/usr/bin/env node
import path from 'node:path'
import os from 'node:os'
import { Client, limitSaid, estMessages, estLater, failReason } from './client.js'
import { loadConfig, saveConfig, readJson, writeJson, providerName, CONFIG_FILE, HOME, TEMP, AUTO_MODEL, isAuto, parseModel, takeIn, whatOf, VERSION, speedOf, jobsOf, track, outOfGit, stampOf, settingsStamp, UNWALKED } from './config.js'
import { loadProfile, strategy, describe, profilePath, profileFrom, holdsNothing } from './probe.js'
import { learnFromUsage, LIMIT_MS, RATE_CAP_MS } from './context.js'
import { loadRankings, scoreOf, refreshInBackground, bestFirst } from './rankings.js'
import { byRecord, useRecords, failedTest } from './record.js'
import { ORCHESTRATOR_DENY, jobNumbers } from './orchestrator.js'
import { Session, transcript, contextReport } from './agent.js'
import { listJobs, getJob, stopJob, removeJob, runningJobs, tailLines, ago as ranFor } from './background.js'
import { checkUpdate, installedVersion, newer, installKind, UPDATE_COMMANDS, packageDir, whatsNew } from './update.js'
import { treeItems, codePlan, move, leaving, leftText, leftFiles } from './tree.js'
import { UI, c, modelName, PERMISSIONS, duration, copyText, overSsh, setTheme, themeCodes, renderDiff, diffLines, DEFAULT_KEYS, loadKeys, width, shortError, wrapWords, ownAsk } from './ui.js'
import { HELP, SECTIONS, COMMANDS, helpText, ARGS, keysHelp, byName, isCommandLine, parseCli } from './commands.js'
import { RemoteUI, RemoteTabs, on as onMain, exit, restart as restartInto, running as tellRunning, themeIs, tellFatal, inWorker } from './remote-ui.js'
import { workerData } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { listFilesAsync, runCommand, clip, declined } from './tools.js'
import { notify as telegram } from './telegram.js'
import { alert, playSound } from './alert.js'
import { watchRunning } from './guard.js'
import { log, ownError, errorText, isBug, writeCrash, crashWhere, LOG_FILE, LOG_DIR, requestLog, useRequestLog, useLogs, pruneLogs, logDays, forceLogs, logContext } from './log.js'
import { prompt, usePromptsFrom, reloadPrompts } from './prompts.js'
import { restore as restoreSnapshot, snapshotOf, adopt, keepInSnapshots, startCleaning, tidyOnce } from './snapshots.js'
import { SWITCHES, effective, checkSwitches, fromLists } from './permissions.js'
import { newChat, saveChat, listChats, loadChat, chatInfo, restoreFiles, ago, forkChat, exportChat, lazyOfLog, neverSaved } from './sessions.js'
import { isTemp } from './snapstore.js'
import { stopServers } from './lsp.js'
import { loadPrices, priceOf, addUsage, money, limitsOf } from './usage.js'
import { Mcp, mcpAuth, loadServers } from './mcp.js'
import { forget } from './oauth.js'
import { loadSkills, fillArgs, extraSkillDirs } from './skills.js'
import { trusted, trust, setupFiles, trustAll } from './trust.js'
import { HeadlessUI, runHeadless, toolNames, PERMISSION_MODES } from './headless.js'
import { findImports, installSkill } from './importer.js'
import { capabilities } from './capabilities.js'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { Memory } from './memory.js'
import { Director } from './director.js'
import { createWorktree, worktreeState, removeWorktree } from './worktree.js'
import { runAcp } from './acp.js'
import { startSettings, setSetting, SETTING_INFO } from './settings.js'
import { setOwnGuide } from './guides.js'
import { loadHooks } from './hooks.js'
import { RESETS, reset, resetPaths, resetCode } from './reset.js'
import { askCouncil } from './council.js'

const LOCAL_SERVERS = ['http://localhost:11434/v1', 'http://localhost:1234/v1', 'http://localhost:8080/v1']

// The guide tool's "heartcode": HeartCode itself, for the model to answer about it and change it when
// asked. Built from the same lists as /help and --help, and the settings as they are now.
function ownGuide(app) {
  const plain = (t) => String(t).replace(/\x1b\[[0-9;]*m/g, '')
  const rows = (list) => list.map(([k, d]) => `- ${k}: ${d}`).join('\n')
  return [
    `# HeartCode ${VERSION}`,
    'A coding agent in the terminal for any OpenAI-compatible model. The user keeps a list of models (#1 first); when one fails (an error, a rate limit, no answer, a broken reply) the next one takes over. Their settings: ~/.heart (config.json); a project\'s: its .heartcode folder.',
    '## Changing HeartCode when the user asks',
    '- A setting below: manage, kind setting, action save, name and value (it is checked, saved and applied at once, in every tab). Allowing more permissions asks the user first.',
    '- The model of this session: manage setting "model" (provider/model). Providers (add, change, key, on/off, remove) and the model list (add, move, take off): manage, kind provider or models (manage help: how). Helpers: /settings.',
    '- API keys: saved when the user gives one, never shown. You never see one (hidden wherever it would show): asked to show a key, say it can\'t be shown here; the user sees it on /settings.',
    '- Skills and MCP servers: manage, kind skill or mcp (manage help: the formats).',
    '- What only the user can do (a key press, a slash command): say exactly what to type.',
    '## Settings now',
    app.settings(),
    '## Slash commands (the user types them)',
    rows(COMMANDS.map(([n, d]) => [n, d])),
    '## Keys',
    rows(keysHelp(app.ui.keys ?? {}, app.cfg?.mouse !== false, Boolean(app.ui.voiceReady?.()))),
    '## The settings page (/settings, or heart settings)',
    rows([
      ['Providers', 'add a provider (its URL and key), switch one off, load its model list and tick models, add coding CLIs'],
      ['Models', 'your models in order (#1 first); Set up… (several at once: helper, jobs, tools, thinking, images, streaming, context)'],
      ['Tests', 'Test all: a short message and a tool call to each model (images too, when it sees them); one that fails moves later in the list'],
      ['When a model fails', 'what happens when the answering model errors, is too slow or rate-limited; the time limits, thinking effort and context window every model gets'],
      ['Mode & workers', 'the mode and which models do which jobs, for every project (one project: /mode, /select_model, /workers)'],
      ['Permissions', 'what HeartCode may do without asking'],
      ['Behavior', 'compacting, formatting after edits, language server checks, updates'],
      ['System prompt', 'read and change every text HeartCode sends the model'],
      ['Web search & browser, MCP servers, Skills', 'add and set them up'],
      ['Appearance, Status bar, Notifications, Voice input', 'terminal colors, the thinking shown, the mouse, the design theme; the status bar items; a sound, a desktop notification, Telegram; dictation'],
      ['Logs, Import & export, Disk use, Settings files', 'what is logged; your setup to another device (API keys only when ticked); what HeartCode keeps on disk and deleting it; the other settings as files'],
    ]),
    '## Without the screen (scripts, other agents)',
    plain(HELP).trim(),
  ].join('\n\n')
}

setOwnGuide((s) =>
  s.ui?.program
    ? "This run is driven by a program (heart -p): HeartCode's settings, providers, keys and models are the program's to set, not yours. Don't change them, by any tool or by hand (~/.heart, .heartcode). Say what to change instead; the user changes it with heart settings."
    : s.director?.app ? ownGuide(s.director.app) : "HeartCode's own guide comes in the main conversation, not a helper's.",
)

const HOWTO = `${c.yellow('No model set up yet.')} Add a provider and choose its models in the browser:

  ${c.cyan('/settings')}          (or ${c.cyan('heart settings')} in another terminal)

${c.dim('Ollama, LM Studio or llama.cpp running on this machine is found on its own.')}`
// said under /mode, /select_model and /workers: what they change, and where to change it for every project
const PROJECT_ONLY = `${c.yellow('· only this project')} ${c.dim('(every project: /settings → Mode & workers)')}`
const NO_MODELS = `${c.yellow('No model chosen yet.')} Choose one on ${c.cyan('/settings')}: a provider's models, click one.`
const ALL_OFF = `${c.yellow('The providers of all the models are switched off.')} Switch one on on ${c.cyan('/settings')}, or add a model of one that's on.`

// The engine side of the command line: src/app.js runs in a worker thread (src/engine.js), the terminal
// on the main thread (src/host.js). Its `ui` is a RemoteUI (src/remote-ui.js): the same calls, sent over.
const kTokens = (n) => (n >= 1e6 ? `${Number((n / 1e6).toFixed(2))}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n)) // 1.05M, not rounded up to 1.1M

const mask = (k) => (k ? (k.length > 12 ? `${k.slice(0, 4)}…${k.slice(-4)}` : '…') : c.dim('no key'))

// The permission switches the user changed: everywhere (config.json), then this project's (.heartcode/permissions.json)
const switchesFile = (root) => path.join(root, '.heartcode', 'permissions.json')
const switchesFor = (cfg, root) => ({ ...cfg.permissionSwitches, ...readJson(switchesFile(root), {}).switches })

class App {
  constructor(cfg, ui, root) {
    Object.assign(this, { cfg, ui, root })
    this.s = null // the Session, built on first use
    this.lists = {} // provider → model ids, cached for this run
    this.chat = newChat(root) // the conversation, saved after every message (sessions.js)
    this.mcp = this.newMcp() // MCP servers (each starts when first used); cfg.mcp: --mcp-config
    this.skills = loadSkills(root)
    this.memory = new Memory(root) // .heartcode/memory: notes linked with [[name]]
    this.director = new Director(this) // the manage tool: skills, MCP servers and settings by asking
    this.later = [] // setting changes that wait until the current message is done
    this.loadProjectModels() // the model(s) you last chose for this folder (.heartcode/models.json)
  }

  // Who does what (the mode, the orchestrator's models, the workers, manual mode's models): the settings page's
  // picks are global (config.json "picks"); /mode, /select_model and /workers typed here change only this project
  // (.heartcode/models.json: this.own), and win in it. A -m model from the command line wins over both.
  loadProjectModels() {
    this.cliSession ??= Boolean(this.cfg.session)
    const file = path.join(this.root, '.heartcode', 'models.json')
    this.own = readJson(file, null) ?? {}
    // once: the picks older versions kept per folder (the settings page wrote them there) become the global ones
    if (this.cfg.picks === undefined && Object.keys(this.own).length && !TEMP) {
      this.cfg.picks = this.own
      saveConfig(this.cfg)
      this.own = {}
      fs.rmSync(file, { force: true })
      log('picks', 'this folder\'s picks are now the global ones (the settings page)')
    }
    this.applyPicks()
  }
  // the picks in force: this project's own, else the global ones (else auto)
  applyPicks() {
    const valid = (l) => (l === 'orchestrators' ? l : (Array.isArray(l) ? l : []).filter((t) => t?.provider && t?.model && this.cfg.providers[t.provider]))
    const has = (v) => v === 'orchestrators' || v.length > 0
    const of = (k) => (this.own?.[k] === 'auto' ? undefined : [this.own?.[k], this.cfg.picks?.[k]].map(valid).find(has)) // 'auto': HeartCode picks in this folder, whatever the global pick
    for (const k of ['orchestrators', 'workers']) of(k) ? (this.cfg[k] = of(k)) : delete this.cfg[k]
    if (!this.cliSession && !this.cfg.pinned) {
      const v = of('session')
      v && v !== 'orchestrators' ? (this.cfg.session = v) : delete this.cfg.session
      this.folderModels = has(valid(this.own?.session))
    }
    this.mode = (this.own?.mode ?? this.cfg.picks?.mode) === 'manual' ? 'manual' : undefined
  }

  saveProjectModels() {
    if (TEMP) return // --temp keeps nothing: the choice lasts for this run only
    const file = path.join(this.root, '.heartcode', 'models.json')
    const strip = (l) => (typeof l === 'string' ? l : l.map((t) => ({ provider: t.provider, model: t.model }))) // 'orchestrators', 'auto': as they are
    const keep = Object.fromEntries(Object.entries(this.own ?? {}).filter(([k, v]) => (k === 'mode' ? v : v === 'orchestrators' || v === 'auto' || (Array.isArray(v) && v.length))).map(([k, v]) => [k, k === 'mode' ? v : strip(v)]))
    if (Object.keys(keep).length) writeJson(file, keep), outOfGit(path.dirname(file), 'models.json') // your choice here, not the project's
    else fs.rmSync(file, { force: true }) // nothing of its own: the global picks
  }

  // Orchestrating (orchestrator.js): interactive does unless /mode manual; a run by a program (-p, an
  // editor) only with --orchestrate.
  orchestrating() {
    return this.ui.noUser ? Boolean(this.orchestrate) : this.mode !== 'manual'
  }
  // The folder's mode and picks again, from .heartcode/models.json (the settings page changed them):
  // at once, or after the task at work
  reloadFolder() {
    const own = readJson(path.join(this.root, '.heartcode', 'models.json'), null) ?? {}
    const apply = () => {
      this.own = own
      this.applyPicks()
      this.s = null
      this.ui.render?.()
    }
    if (this.ui.busySince || this.working) this.later.push(apply)
    else apply()
  }
  // Alt+O, /jobs: the orchestrator's jobs of this message (all of them when this one has none), each with
  // the models tried (why each was picked, how it ended), its steps with times, the watch's notes, its thinking, its answer
  showJobs() {
    const { ui } = this
    const all = this.s?.jobs ?? []
    if (!all.length) return ui.notice(this.orchestrating() ? 'No jobs yet: the orchestrator gives them out as it works' : 'No jobs: /mode orchestrator for the orchestrator', 3000)
    const now = all.filter((j) => j.turn === this.chat.turns.length)
    const list = now.length ? now : all
    const at = (j, t) => c.faint(jobClock(t - j.started).padStart(5))
    const text = list.map((j) => {
      const mark = !j.ended ? c.running('⠋') : j.by ? c.ok('✓') : c.err('✗')
      const lines = [`${mark} ${c.bold(`#${j.n} ${j.description}`)}  ${c.faint(`${j.kind} · ${j.size ?? ''} · ${jobNumbers(j, true)}`)}`]
      j.tries.forEach((t, i) => lines.push(`   ${i + 1}. ${c.info(modelName(t.provider, t.model))} ${c.faint(`— why: ${t.chose ?? ''}`)}\n      ${t.why === 'done' ? c.ok('✓ done') : c.warn(`✗ ${t.why}`)}`))
      if (!j.ended && j.model) lines.push(`   ${c.running('⠋')} ${c.info(modelName(j.provider, j.model))} ${c.faint(`at work: ${j.now ?? 'starting'}`)}`)
      for (const x of j.log) lines.push(`   ${at(j, x.at)} ${c.info(x.name)} ${x.detail} ${c.faint(`· ${x.model}`)}`)
      for (const w of j.watch) lines.push(`   ${at(j, w.at)} ${c.faint(`⏸ watch: ${w.text}`)}`)
      if (j.thoughts.trim()) lines.push(`   ${c.faint(c.italic(`✻ thinking: ${j.thoughts.trim().replace(/\s+/g, ' ').slice(-600)}`))}`)
      if (j.answer) lines.push(`   ${c.bold('●')} ${j.answer.replace(/\n/g, '\n     ')}`)
      return lines.join('\n')
    }).join('\n\n')
    ui.showText(`Jobs of ${now.length ? 'this message' : 'this conversation'} · ${list.length}`, text, 'show_jobs')
  }

  // The models that take the orchestrator's jobs: the ones /workers picked here (still in your list,
  // their provider on), else all of yours
  workers() {
    if (this.cfg.workers === 'orchestrators') return this.orchestratorModels() // only the orchestrator's model(s)
    const mine = this.myModels()
    const picked = (this.cfg.workers ?? []).filter((w) => mine.some((t) => t.provider === w.provider && t.model === w.model))
    return picked.length ? picked : this.orchestratorModels() // none picked: the orchestrator does everything itself
  }
  // The models side jobs may use (sub-tasks, council, handoffs, image descriptions, reviews, chores, summaries):
  // the one place that decides. Orchestrator: the workers (none picked: its own models). Manual: this session's
  // models (one model: always that one), unless you picked workers and no set of models.
  sideModels() {
    const { cfg } = this
    if (this.orchestrating()) return this.workers()
    const picked = cfg.workers === 'orchestrators' || (Array.isArray(cfg.workers) && cfg.workers.length)
    return picked && !cfg.session && !cfg.pinned ? this.workers() : this.sessionModels()
  }
  // What /select_model picks: the orchestrator's model(s) while orchestrating (workers still come from
  // your whole list), else the models that answer (manual). Each folder keeps both.
  slot() {
    return this.orchestrating() ? 'orchestrators' : 'session'
  }
  // The orchestrator's models, best first by their score, those that call tools and
  // passed their test; the next takes over when one fails (the rotation). Built at most every few seconds.
  orchestratorModels() {
    const all = this.myModels()
    // the ones you picked (/select_model, or -m), in your order: they lead
    const picked = (this.cfg.orchestrators?.length ? this.cfg.orchestrators : this.cfg.pinned ? this.cfg.session : [])?.filter((t) => this.cfg.providers[t.provider] && (this.cfg.pinned || !this.cfg.providers[t.provider].off) && t.model) ?? []
    if (picked.length) return picked
    if (this.orchMemo?.cfg === this.cfg && this.orchMemo.n === all.length && Date.now() - this.orchMemo.at < 5000) return this.orchMemo.list.slice()
    const able = all.filter((t) => this.abilities(t).tools && !failedTest(t))
    const list = able.length ? [...bestFirst(able), ...all.filter((t) => !able.includes(t))] : all
    this.orchMemo = { cfg: this.cfg, n: all.length, at: Date.now(), list }
    return list.slice()
  }

  newMcp() {
    const mcp = new Mcp(this.root, this.cfg.mcp)
    // a remote server asks to sign in: its page opens in the browser (and the link is shown)
    if (!this.ui.noUser)
      mcp.onSignIn = (name, url) => {
        this.ui.print(`${c.info('↗')} ${c.bold(name)} ${c.muted('needs a sign-in; opening the browser…')}\n  ${c.faint(url)}`)
        const [cmd, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url]
        spawnSync(cmd, args, { stdio: 'ignore' })
        this.ui.spinner(`waiting for the sign-in to ${name} in the browser · Esc twice to stop`)
      }
    return mcp
  }

  // After a skill or MCP server was saved or deleted (the settings page, the director, /import):
  // from the next tool call. The old servers are stopped once the message in progress is done
  // (busy), so a call to one of them finishes.
  reload(kind, busy = false) {
    if (kind === 'skill') this.skills = loadSkills(this.root)
    if (kind === 'mcp') {
      const old = this.mcp
      this.mcp = this.newMcp()
      busy ? this.later.push(() => old.dispose()) : old.dispose()
    }
    if (this.s) Object.assign(this.s, { skills: this.skills, mcp: this.mcp })
  }

  afterLine() {
    for (const fn of this.later.splice(0)) fn()
  }

  // The settings the director can change (manage, kind setting).
  // Every setting the model may change (manage), with its value now and what it takes
  settings() {
    const { cfg, ui } = this
    const now = (k) => (k === 'permissions' ? ui.permission : k === 'effort' ? (cfg.effort ?? 'default') : k in cfg && cfg[k] !== undefined ? (typeof cfg[k] === 'boolean' ? (cfg[k] ? 'on' : 'off') : cfg[k]) : '(default)')
    return [
      ...Object.entries(SETTING_INFO).map(([k, [takes, what]]) => `${k}: ${now(k)} — ${what} (${takes})`),
      `model: ${this.inUse() ? `${this.inUse().provider} ${this.inUse().model}` : '(none)'} — the model this session uses (provider/model, or a model of the current provider)`,
      `providers: ${Object.keys(cfg.providers).join(', ') || '(none)'}`,
      `snapshot_keep: ${keepInSnapshots(this.root)} — paths in this folder always kept in its /rewind snapshots, also ones HeartCode's model left out (comma-separated, relative to the folder; "all": the whole folder, also when it was found not worth saving; "none": nothing; this folder only)`,
      'Everything else (providers, keys, the model list and order, helpers, MCP servers, hooks, the status bar, logs, Telegram, notifications): /settings in the browser.',
    ].join('\n')
  }

  // Providers and the model list, for the manage tool, through the settings page's own code (checked,
  // saved and taken in as there). An API key goes in, never out: nothing here says one, not even masked.
  async manageModels(kind, args, s) {
    const { cfg, ui } = this
    const tabs = () => (this.tabs ? this.tabs.list.map((t) => t.app) : [this])
    const conf = typeof args.config === 'object' && args.config ? args.config : {}
    // the list as saved: a model given for this run (-m, -u) stands in for #1 here, not on disk
    const first = () => (cfg.pinned || (cfg.adhoc && cfg.provider === cfg.adhoc) ? readJson(CONFIG_FILE, {}) : cfg)
    const order = () => [...(cfg.providers[first().provider] && first().model ? [{ provider: first().provider, model: first().model }] : []), ...(cfg.rotation?.then ?? [])]
    const line = (n, p) => `${n}: ${p.baseUrl} · ${p.apiKey ? 'key set' : 'no key'}${p.off ? ' · off' : ''} · ${order().filter((t) => t.provider === n).length} in your list`
    if (args.action === 'help') return prompt('agent/director-help', Object.fromEntries(['args', '1', '2'].map((k) => [k, `{{${k}}}`])))
    if (kind === 'provider' && (args.action === 'list' || (args.action === 'show' && !args.name))) return Object.entries(cfg.providers).map(([n, p]) => line(n, p)).join('\n') || '(no providers)'
    if (kind === 'models' && (args.action === 'list' || args.action === 'show')) return order().map((t, i) => `#${i + 1} ${t.provider}/${t.model}`).join('\n') || '(the list is empty)'
    const page = await startSettings({ cfg, root: this.root, apply: (what) => applySettings(tabs(), cfg, what) })
    try {
      if (kind === 'provider') {
        const name = String(args.name ?? conf.name ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') // as the page names it
        const old = cfg.providers[name]
        if (args.action === 'show') return old ? line(name, old) : `error: no provider "${name}"`
        if (args.action === 'delete') {
          if (!old) return `error: no provider "${name}"`
          const ok = await ui.confirm(`Remove the provider ${name} and its models from your list?`, 'edit')
          if (ok !== true) return declined(s, ok, 'The user declined.')
          await page.api('POST /api/provider/delete', { name })
          return `Removed the provider ${name}.`
        }
        if (args.action !== 'save') return 'error: action must be list, show, save or delete'
        if (!name) return 'error: give the provider a name'
        const baseUrl = conf.baseUrl ?? conf.url ?? old?.baseUrl
        if (!baseUrl) return 'error: a new provider needs its baseUrl (config.baseUrl)'
        const key = String(conf.apiKey ?? conf.key ?? '').trim()
        if (conf.baseUrl || conf.url || key || !old) await page.api('POST /api/provider', { name, baseUrl, apiKey: key, keepKey: !key && Boolean(old) }) // no key given: the one it has stays
        if (typeof conf.on === 'boolean' || typeof conf.off === 'boolean') await page.api('POST /api/provider/on', { name, on: conf.on ?? !conf.off })
        return `${old ? 'Changed' : 'Added'} the provider: ${line(name, cfg.providers[name])}${old ? '' : '. Its models: add them to the list by name (manage models save), or the user loads its list on /settings'}${key ? '. The key is saved and hidden from now on: never repeat it, say only that it was saved' : ''}`
      }
      // the model list: add or move one ({ model: "provider/model", at: place }), or take one off
      const want = String(conf.model ?? args.name ?? '').trim()
      const i = want.indexOf('/')
      const t = { provider: want.slice(0, i), model: want.slice(i + 1) }
      if (i < 1 || !t.model) return 'error: give the model as provider/model'
      if (!cfg.providers[t.provider]) return `error: no provider "${t.provider}"; manage list kind provider shows them`
      const list = order().filter((x) => x.provider !== t.provider || x.model !== t.model)
      if (args.action === 'delete') {
        if (list.length === order().length) return `error: ${want} isn't in the list`
      } else if (args.action === 'save') {
        const at = Number(conf.at ?? args.value)
        list.splice(Number.isInteger(at) && at >= 1 ? Math.min(at, list.length + 1) - 1 : list.length, 0, t)
      } else return 'error: action must be list, save or delete'
      await page.api('POST /api/order', { list })
      const n = list.findIndex((x) => x.provider === t.provider && x.model === t.model)
      return args.action === 'delete' ? `Took ${want} off the list (${list.length} left).` : `${want} is #${n + 1} of ${list.length}${n === 0 ? ' (the model new messages start with)' : ''}.`
    } catch (e) {
      return `error: ${e.message}`
    } finally {
      page.close()
    }
  }

  // A setting that can be this project's own or every project's (the manage tool, after the user said which):
  // the mode, the picks (the settings page's Mode & workers), the permission switches
  applyScoped(name, value, where) {
    const { cfg, ui } = this
    const v = value.trim()
    const global = where === 'global'
    const at = global ? 'every project' : 'this project'
    if (name === 'permission_switches') {
      let sw
      try {
        sw = checkSwitches(typeof value === 'string' && v.startsWith('{') ? JSON.parse(v) : fromLists(...v.split(/\s*;\s*/)))
      } catch (e) {
        return `error: permission_switches: ${e.message} (like {"web": "ask", "shell": "allow"})`
      }
      if (global) (cfg.permissionSwitches = { ...cfg.permissionSwitches, ...sw }), saveConfig(cfg)
      else writeJson(switchesFile(this.root), { switches: { ...readJson(switchesFile(this.root), {}).switches, ...sw } }), outOfGit(path.dirname(switchesFile(this.root)), 'permissions.json')
      if (!ui.noUser) ui.overrides = switchesFor(cfg, this.root)
      return `permission switches (${at}): ${Object.entries(sw).map(([k, x]) => `${k} ${x}`).join(', ')}`
    }
    let pick
    if (name === 'mode') {
      if (!['orchestrator', 'manual'].includes(v)) return 'error: mode must be orchestrator or manual'
      pick = v
    } else if (/^(auto|none|all|)$/i.test(v)) pick = null
    else if (name === 'workers' && /^orchestrators?$/i.test(v)) pick = 'orchestrators'
    else {
      const mine = this.myModels()
      pick = []
      for (const spec of v.split(',').map((x) => x.trim()).filter(Boolean)) {
        const t = mine.find((x) => `${x.provider}/${x.model}` === spec) ?? mine.find((x) => x.model === spec)
        if (!t) return `error: "${spec}" isn't in the model list (provider/model); manage list kind models shows it`
        pick.push({ provider: t.provider, model: t.model })
      }
    }
    const slot = name === 'models' ? 'session' : name
    const picks = global ? (cfg.picks = { ...cfg.picks }) : (this.own ??= {})
    if (pick === null || (slot === 'mode' && pick === 'orchestrator' && global)) delete picks[slot]
    else picks[slot] = pick
    if (global) saveConfig(cfg)
    else this.saveProjectModels()
    this.later.push(() => (this.applyPicks(), (this.s = null))) // from the next message: this one goes on as it started
    log('director', `${name} (${at}) = ${v || 'none'}`)
    return `${name} for ${at}: ${pick === null ? (slot === 'workers' ? 'none picked' : 'auto') : Array.isArray(pick) ? pick.map((t) => t.model).join(', ') : pick} (from the next message)${global ? '' : '. Every project: the settings page, Mode & workers'}`
  }

  applySetting(name, value) {
    const { cfg, ui } = this
    const v = value.trim()
    const bool = /^(on|true|yes)$/i.test(v) ? true : /^(off|false|no)$/i.test(v) ? false : null
    const bad = (choices) => `error: ${name} must be ${choices}`
    const save = (msg) => (saveConfig(cfg), log('director', `setting ${name} = ${v}`), msg)
    switch (name) {
      case 'permissions': {
        if (!PERMISSIONS.some(([p]) => p === v)) return bad('all, commands, ask or plan')
        // allowing more than now: only if you say yes (the model can't give itself more on its own)
        const free = (p) => ['plan', 'ask', 'commands', 'all'].indexOf(p)
        if (free(v) <= free(ui.permission)) return (ui.setPermission(v), `permissions: ${v}`)
        return ui.confirm(`The model wants to change permissions from "${ui.permission}" to "${v}". Allow?`, 'command').then((ok) => (ok === true ? (ui.setPermission(v), `permissions: ${v}`) : `The user didn't allow it; permissions stay "${ui.permission}".`))
      }
      case 'effort':
        if (!ARGS.effort.some(([o]) => o === v)) return bad('default, low, medium or high')
        cfg.effort = v === 'default' ? undefined : v
        if (this.s?.strat.thinking) this.s.client.effort = effortOf(cfg)
        return save(`effort: ${v}`)
      case 'auto_compact':
      case 'director':
        if (bool === null) return bad('on or off')
        cfg[name === 'director' ? 'director' : 'autoCompact'] = bool
        if (name === 'auto_compact' && this.s) this.s.autoCompact = bool
        return save(`${name}: ${bool ? 'on' : 'off'}${name === 'director' ? ' (from the next message)' : ''}`)
      case 'snapshot_keep':
      case 'snapshotKeep':
        return (log('director', `setting ${name} = ${v}`), keepInSnapshots(this.root, v || 'none'))
      case 'model': {
        const { provider: p, model: m } = parseModel(v, cfg.providers, cfg.provider)
        if (!cfg.providers[p] || !m) return `error: give provider/model or a model of the current provider; providers: ${Object.keys(cfg.providers).join(', ')}`
        // headless (-p) and editors (ACP): the program that started HeartCode chooses the model
        if (this.ui instanceof HeadlessUI) return 'error: the model can\'t be switched here: the program that started HeartCode chooses it'
        this.later.push(() => this.use(p, m).catch((e) => ui.warn(e.message)))
        return `switching to ${p} · ${m} after this reply`
      }
      default: {
        // the settings page's General: checked the same way, saved, and taken in at once (every tab)
        const key = name.replace(/_(\w)/g, (_, ch) => ch.toUpperCase()) // log_days → logDays
        if (!(key in SETTING_INFO)) return `error: no setting "${name}"; manage list kind setting shows them`
        const value = bool ?? (/^\d+$/.test(v) ? Number(v) : key === 'context' && /^(|default|none)$/i.test(v) ? null : v)
        let notes
        try {
          notes = setSetting(cfg, key, value)
        } catch (e) {
          return `error: ${e.message}`
        }
        saveConfig(cfg)
        log('director', `setting ${key} = ${v}`)
        applySettings(this.tabs ? this.tabs.list.map((t) => t.app) : [this], cfg, `setting:${key}`)
        return [`${key}: ${typeof value === 'boolean' ? (value ? 'on' : 'off') : v || 'default'}`, ...notes.map((n) => n.text)].join('\n')
      }
    }
  }

  // The model, its probe and strategy for a provider and model (probed once, then cached).
  // quiet: for a helper: nothing printed about the model, the settings left alone.
  async engine(provider, model, ui, signal, { quiet = false } = {}) {
    const { cfg } = this
    const client = this.client(provider, model)
    let price = null
    // tokens and cost, into the chat (also a helper's, the probe's, compaction's)
    client.price = () => price
    let failed = null // { t, e }: the failure that made the model list move on (said with the model that answered)
    let ok = false // a reply came since it
    const spend = (u) => addUsage((this.chat.usage ??= {}), u, price)
    // serverCount: the conversation's last request size (lastTokens) is the server's, not HeartCode's estimate (/context)
    client.onSpend = function (u) {
      if ((this.purpose ?? 'chat') === 'chat') this.serverCount = Boolean(u.total_tokens)
      ok = true
      spend(u)
    }
    client.onRetry = (err, ms, attempt, next) => ui.retrying(err, ms, attempt, next) // keep trying until Esc (also while probing)
    // a failed request: what it says about the model's limits is learned
    client.onFail = (e, t) => {
      if (e.name === 'AbortError') return
      if (ok) [failed, ok] = [null, false] // the first failure since a reply: why the list moves on (onSwitch)
      failed ??= { t, e }
      // "too large" with the limit stated (Groq: "Limit 2000 … tokens per minute"): kept in its profile,
      // so it isn't sent what it can't take
      const said = limitSaid(e)
      if (said) {
        const cl = this.client(t.provider, t.model)
        const p = loadProfile(cl) || profileFrom(cl, limitsOf(t.provider, cl.baseUrl, t.model))
        if (said.rate) p.rateCap = { tokens: said.tokens, until: Date.now() + RATE_CAP_MS }
        else Object.assign(p, { inputLimit: said.tokens, inputLimitAt: Date.now() })
        writeJson(profilePath(cl), p)
        log('context', `${t.provider}/${t.model}: ${said.rate ? 'a per-minute cap' : 'a request limit'} of ${said.tokens} tokens, from its provider`)
      }
    }
    // the model list (settings page): another model answered
    // told once the reply that came is closed (it's known before the reply's last line ends: it'd go on
    // that line): the agent says it then (announceSwitch), else right after
    let switched = null
    client.announceSwitch = () => switched && (ui.print(switched), (switched = null))
    client.onNotice = (text) => ui.print(c.faint(text))
    client.onSwitch = (t) => {
      const i = client.rotation.list.indexOf(t)
      const f = failed?.e
      const from = failed?.t
      // why, in plain words: what kind of failure, not the raw error
      const m = failed?.t.model
      const why = !f ? (i ? 'the model before it failed' : 'back to your first model')
        : f.saidError ? `${m} answered with an error`
        : f.filtered ? `${m}'s provider filtered its reply`
        : f.status === 429 ? `${m} hit its rate limit`
        : f.status === 401 ? `${m}'s key was refused`
        : f.status === 403 ? `${m}'s provider refused access`
        : f.status === 404 ? `${m} isn't available at its provider`
        : f.status >= 500 ? `${m}'s provider had an error (${f.status})`
        : !f.status && /time|didn't start|stalled|not answering/i.test(f.message) ? `${m} didn't answer in time`
        : !f.status ? `${m}'s provider couldn't be reached`
        : `${m} failed (${clip(shortError(f), 60)})`
      failed = null
      switched = c.faint(`↻ ${t.model} takes over · ${why}`)
      ui.event?.({ subtype: 'model_switch', from: from ? `${from.provider}/${from.model}` : null, to: `${t.provider}/${t.model}`, reason: f ? (f.status === 429 ? 'rate-limited (429)' : shortError(f)) : null, place: i + 1 })
      setImmediate(client.announceSwitch)
    }
    if (cfg.maxRetries !== undefined) client.retryIf = (e, attempt) => attempt < cfg.maxRetries // headless: then give up
    let profile = await getProfile(client, ui, quiet)
    const strat = {}
    // The model asked from now on (at first, and when the model list moves on): its own profile,
    // abilities (sees images? calls tools? its window), thinking effort, price, and what its
    // provider refuses. client.can: what the conversation is fitted to before each request.
    const apply = () => {
      for (const k of Object.keys(strat)) delete strat[k]
      Object.assign(strat, strategy(profile, cfg))
      Object.assign(client, { tokenRatio: profile.tokenRatio ?? 1, knownGood: profile.largestAccepted ?? 0, can: strat, effort: strat.thinking ? effortOf(cfg) : undefined })
      for (const [q, at] of Object.entries(profile.quirks ?? {})) if (Date.now() - at < LIMIT_MS) client.quirks[q] = true
      price = priceOf(client.provider, client.baseUrl, client.model)
      if (this.s?.client === client) this.s.profile = profile // /model_info, the settings page
    }
    apply()
    // the profile file as this run last read or wrote it: changed since (the settings page, another
    // HeartCode, a helper on the same model), it's read again before the next request
    let stamp = stampOf(profilePath(client))
    client.onUse = (t) => {
      profile = loadProfile(client) || profileFrom(client, limitsOf(t.provider, client.baseUrl, t.model))
      stamp = stampOf(profilePath(client))
      apply()
      log('rotate', `${t.provider} · ${t.model}: ${strat.actions}${strat.vision ? ', images' : ''}, ~${strat.context} tokens`)
    }
    // The settings as they are now, whatever did or didn't tell this run they changed: before every
    // request (this model's, a helper's, guided mode's, a summary's) and before a tool's result is cut
    // to the window (a command can run for minutes). Nothing goes on with an old copy.
    client.refresh = () => {
      syncSettings()
      const speed = speedOf(this.cfg) // the settings page's seconds (config.js)
      client.startMs = 1000 * speed.replyStart // a reply must start within this, else the next model
      client.idleMs = 1000 * speed.replyIdle // a reply that stops sending for this long: stalled
      if (stampOf(profilePath(client)) !== stamp) client.onUse({ provider: client.provider, model: client.model })
    }
    // What this run learned about the model, onto its file as it is now: the rest (what you set up for
    // it on the settings page, a measured window, models.dev's word) stays the file's. The provider's
    // refusals that another connection to it (a helper) learned meanwhile are kept too.
    const save = () => {
      const file = profilePath(client)
      const disk = readJson(file, null)
      if (!disk && holdsNothing(profile)) return apply() // nothing learned or set yet: no file for it (probe.js)
      if (disk?.model === profile.model) {
        const out = { ...disk, quirks: { ...disk.quirks, ...profile.quirks } }
        for (const k of LEARNED) k in profile ? (out[k] = profile[k]) : delete out[k]
        if (disk.source === 'assumed' && profile.source !== 'assumed') out.source = profile.source // models.dev knows it now
        profile = out
      }
      writeJson(file, profile)
      stamp = stampOf(file)
      settingsSeen('profile') // its own write: not a change to take in
      apply()
    }
    // What the window is, learned while working (context.js); kept in the profile for next time.
    const learned = () => {
      Object.assign(strat, (({ context, contextSure, ratio, reply }) => ({ context, contextSure, ratio, reply }))(strategy(profile, cfg)))
      Object.assign(client, { tokenRatio: profile.tokenRatio ?? 1, knownGood: profile.largestAccepted ?? 0 })
      save()
    }
    // A part of the request this model's provider refused and the request worked without: kept for
    // a day (images: the model is treated as not seeing them).
    client.onLearn = (quirk) => {
      profile.quirks = { ...profile.quirks, [quirk]: Date.now() }
      if (quirk === 'noImages') strat.vision = false
      save()
      log('quirk', `${client.model}: ${quirk} (kept for a day)`)
    }
    client.onUsage = (used, estimate) => {
      const was = profile.largestAccepted
      const change = learnFromUsage(profile, used, estimate)
      if (change === 'cut') ui.warn(`${client.model} silently cut a request to ~${profile.inputLimit} tokens: that's its window here; keeping the conversation within it`)
      if (change) log('context', `${change}: ${used} tokens counted, ~${estimate} estimated; window now ${strategy(profile, cfg).context}`, { was, largestAccepted: profile.largestAccepted, inputLimit: profile.inputLimit, tokenRatio: profile.tokenRatio })
      if (change) learned()
    }
    // models.dev's published size for the model (a day old at most): used when the server doesn't say
    loadPrices().then(() => {
      price = priceOf(client.provider, client.baseUrl, client.model)
      const known = limitsOf(provider, client.baseUrl, model) ?? undefined
      if (profile.model !== model || JSON.stringify(known) === JSON.stringify(profile.known)) return // (a switched-to model: its own)
      profile.known = known
      if (known && profile.source === 'assumed') profile.source = 'models.dev' // it's listed now
      learned()
      ui.render?.()
    })
    return { client, profile, strat }
  }

  setChat(chat) {
    this.chat = chat
    if (this.s) Object.assign(this.s, { chat, counted: null, compactFailedAt: 0 }) // the last chat's token count and failed compaction aren't this one's
  }

  // The conversation's size, estimated, for what's in it now: a long one is counted in the background
  // (the status bar redraws when it's done), null until then.
  estimate(ratio) {
    const m = this.chat?.messages ?? []
    const e = this.est
    if (e?.msgs === m && e.len === m.length) return e.tokens == null ? null : Math.round(e.tokens * ratio)
    const was = e?.msgs === m ? e.tokens : null
    if (m.length <= 300) return Math.round(((this.est = { msgs: m, len: m.length, tokens: estMessages(m) }).tokens) * ratio)
    const now = (this.est = { msgs: m, len: m.length, tokens: was })
    estLater(m, (n) => ((now.tokens = n), this.est === now && this.ui.render?.()))
    return was == null ? null : Math.round(was * ratio)
  }

  save() {
    this.chat.log = this.ui.log
    saveChat(this.chat)
  }

  // /btw: a side question, answered from the conversation so far and never added to it. While a
  // task works it's typed into the busy input and runs at once (working: true), beside the task.
  async btw(question, working = false) {
    const { ui } = this
    if (!question.trim()) return ui.print(`${c.cyan('/btw')} ${c.muted('<question>')} ${c.faint('asks something on the side, also while HeartCode works; the answer stays out of the conversation')}`)
    const s = await this.session()
    if (!s) return
    if (!working) ui.spinner('answering on the side')
    const bar = c.info('┃')
    try {
      const answer = await s.side(question, working ? undefined : this.signal)
      if (!working) ui.stopSpin()
      ui.print(`${bar} ${c.info(c.bold('btw'))} ${c.muted(clip(question.split('\n')[0], 100))}\n${(answer || c.faint('(no answer)')).split('\n').map((l) => `${bar} ${l}`).join('\n')}`)
    } catch (e) {
      if (!working) ui.stopSpin()
      ui.print(`${bar} ${c.info(c.bold('btw'))} ${c.red(e.name === 'AbortError' ? 'stopped' : `failed: ${e.message}`)}`)
    }
  }

  // /council: the question to your best 2-3 models at once (council.js); their answers compared. Not added to the conversation.
  async council(question) {
    const { ui } = this
    if (!question.trim()) return ui.print(`${c.cyan('/council')} ${c.muted('<question>')} ${c.faint('asks your best 2-3 models at once and compares their answers; the answer stays out of the conversation')}`)
    const s = await this.session()
    if (!s) return
    const bar = c.info('┃')
    try {
      const answer = await askCouncil(s, question, this.signal, { history: true })
      ui.stopSpin()
      ui.print(`${bar} ${c.info(c.bold('council'))} ${c.muted(clip(question.split('\n')[0], 100))}\n${answer.split('\n').map((l) => `${bar} ${l}`).join('\n')}`)
    } catch (e) {
      ui.stopSpin()
      ui.print(`${bar} ${c.info(c.bold('council'))} ${c.red(e.name === 'AbortError' ? 'stopped' : `failed: ${e.message}`)}`)
    }
  }

  // /resume: pick one of this folder's saved sessions and continue it.
  async resume(chat) {
    const { ui } = this
    if (!chat) {
      const chats = listChats(this.root).filter((x) => x.id !== this.chat.id)
      if (!chats.length) return ui.print('No earlier sessions in this folder yet.')
      const it = await ui.pick('Resume which session?', chats.map((x) => ({ label: `${x.num ? `#${x.num} ` : ''}${x.title}`, desc: `${ago(x.updated)} · ${x.count} message${x.count > 1 ? 's' : ''}`, chat: x })))
      if (!it) return
      chat = it.chat
    }
    if (!('log' in chat)) {
      // as listed (sessions.js): its title and when, not the conversation. Read now, the screen already up (and the input live
      // in the first frame after); its earlier parts are read when the screen gets to them
      ui.notice('Opening the session…', 0)
      ui.render?.()
      await new Promise((r) => setImmediate(r))
      const t0 = Date.now()
      const read = loadChat(chat.id, this.root, { lazy: true })
      if (!read) return ui.warn(`couldn't read the session ${chat.id} (too big, or damaged)`)
      log('session', `read "${read.title}" in ${Date.now() - t0}ms`)
      chat = read
    }
    this.setChat(chat)
    ui.setLog(chat.log, chat.lazyLog)
    ui.notice(`resumed ${chat.num ? `#${chat.num} ` : ''}"${chat.title}" · ${chat.turns.length} message${chat.turns.length > 1 ? 's' : ''} · ${ago(chat.updated)}`, 8000)
  }

  // /rewind: back to before one of your messages; the conversation, the files HeartCode changed, or both.
  async rewind() {
    const { ui, chat } = this
    if (!chat.turns.length) return ui.print('Nothing to rewind yet.')
    const turns = chat.turns.map((t, i) => ({ t, i })).reverse()
    const pickTurn = await ui.pick(
      'Go back to before which message?',
      turns.map(({ t, i }) => {
        const n = Object.keys(chat.turns.slice(i).reduce((all, x) => Object.assign(all, x.files), {})).length
        const num = `${i + 1}.`.padStart(String(chat.turns.length).length + 1) // its number in the conversation, newest first
        const k = t.counts // what that message did to the files (shell commands' included)
        const did = k ? [k.changed && `${k.changed} changed`, k.created && `${k.created} created`, k.deleted && `${k.deleted} deleted`].filter(Boolean).join(', ') + (k.shell ? ` (${k.shell} by shell)` : '') : ''
        return { label: `${num} ${t.task.split('\n')[0].slice(0, 70)}`, desc: `${ago(t.at)}${did ? ` · it: ${did}` : ''}${n ? ` · ${n} file${n > 1 ? 's' : ''} changed since` : ''}`, i }
      }),
    )
    if (!pickTurn) return
    const i = pickTurn.i
    const turn = chat.turns[i]
    const changed = Object.keys(chat.turns.slice(i).reduce((all, x) => Object.assign(all, x.files), {}))
    const snapAt = await snapshotOf(this.root, chat.id, turn) // as it is in the store now ('' when it isn't there any more)
    const code = changed.length > 0 || Boolean(snapAt) // the files HeartCode changed, or (a snapshot) every file, shell commands' changes too
    const options = [
      ...(code ? [{ label: 'Restore conversation and code', conversation: true, code: true }] : []),
      { label: 'Restore conversation', desc: code ? 'keep the files as they are now' : '', conversation: true },
      ...(code ? [{ label: 'Restore code', desc: snapAt ? 'every file as it was then (also what commands changed); keep the conversation' : `put back ${changed.join(', ')}; keep the conversation`, code: true }] : []),
      { label: 'Cancel' },
    ]
    const how = await ui.pick('Restore what?', options)
    if (!how || (!how.conversation && !how.code)) return
    if (how.code && !how.conversation) {
      const files = restoreFiles(chat, i)
      const snap = snapAt ? await restoreSnapshot(this.root, snapAt) : null // the rest: shell commands' changes
      for (const f of [...(snap?.restored ?? []), ...(snap?.removed ?? [])]) if (!files.includes(f)) files.push(f)
      log('rewind', `files restored to before "${turn.task}":`, files)
      for (const t of chat.turns.slice(i)) t.files = {}
      chat.messages?.push({ role: 'user', content: prompt('agent/files-restored', { task: turn.task, files: files.join(', ') }) })
      ui.notice(`restored ${files.join(', ')} to before "${turn.task.split('\n')[0].slice(0, 60)}"`, 8000)
    }
    if (how.conversation) {
      // what came after is kept as a branch (/tree), never lost: with its files as they are now,
      // so the move puts the files back (not restoreFiles before it)
      chat.log = ui.log // (not read in whole: the cut reads only the part it ends in)
      const { files } = move(chat, null, i, { code: Boolean(how.code) })
      const snap = how.code && snapAt ? await restoreSnapshot(this.root, snapAt) : null // the rest: shell commands' changes
      for (const f of [...(snap?.restored ?? []), ...(snap?.removed ?? [])]) if (!files.includes(f)) files.push(f)
      log('rewind', `files restored to before "${turn.task}":`, files)
      ui.setLog(chat.log, lazyOfLog(chat.log))
      ui.notice(`${how.code ? `Restored ${files.join(', ') || 'nothing (no file differed)'} · ` : ''}the messages after it are kept as a branch: /tree goes back to them`, 8000)
      this.nextInput = turn.task // back in the input, to edit and send again
    }
    log('rewind', `to before message ${i + 1}`, { conversation: Boolean(how.conversation), code: Boolean(how.code) })
    if (this.s) this.s.client.lastTokens = 0
    this.save()
  }

  // /tree: every message of this session, on every branch; go to any of them. The branch you
  // leave is kept, the files can follow, and a summary of what you leave can come along.
  async tree() {
    const { ui, chat } = this
    if (!chat.turns.length && !chat.branches?.length) return ui.print('Nothing here yet: the tree grows as messages are sent and rewound (/rewind, /tree).')
    chat.log = await ui.fullLog()
    const n = (chat.branches?.length ?? 0) + 1
    const it = await ui.pick(`This session${n > 1 ? `, ${n} branches` : ''} · pick a message`, treeItems(chat, ago))
    if (!it) return
    const atEnd = !it.branch && it.keep + 1 === chat.turns.length // the last message where you are
    const go = await ui.pick('Go there how?', [
      ...(atEnd ? [] : [{ label: 'Continue after this message', desc: it.end ? 'where that branch ended' : 'its answer and what came before it', keep: it.keep + 1 }]),
      { label: 'Edit this message and send it again', desc: 'a new branch from just before it', keep: it.keep, edit: true },
      { label: 'Cancel' },
    ])
    if (go?.keep === undefined) return
    const { plan, unknown } = codePlan(chat, it.branch, go.keep)
    let code = true
    if (plan.length) {
      const names = plan.map(([rel]) => rel)
      const how = await ui.pick('And the files?', [
        { label: 'Switch them too', desc: `${names.length} file${names.length > 1 ? 's' : ''} as they were there: ${clip(names.join(', '), 80)}`, code: true },
        { label: 'Keep them as they are now', code: false },
      ])
      if (!how) return
      code = how.code
    }
    let summarize = false
    if (leaving(chat, it.branch, go.keep) && (this.s || this.cfg.providers[this.cfg.provider])) {
      const a = await ui.pick('Bring a summary of the messages left behind?', [
        { label: 'Yes', desc: 'one request to the model, so this branch knows what was tried there', yes: true },
        { label: 'No', desc: 'they stay in the tree, the model just won\'t know about them' },
      ])
      if (!a) return
      summarize = Boolean(a.yes)
    }
    const { left, files } = move(chat, it.branch, go.keep, { code, left: true })
    ui.setLog(chat.log)
    if (files.length) ui.notice(`files now as on this branch: ${files.join(', ')}`, 8000)
    if (code && unknown.length) ui.warn(`not known how ${unknown.join(', ')} looked there; left as they are`)
    if (summarize) {
      const s = await this.session()
      if (s) {
        ui.spinner('summarizing the branch left behind')
        try {
          const changedThere = leftFiles(left)
          const summary = await s.summarizeBranch(leftText(left, transcript), changedThere, this.signal)
          chat.branchNote = prompt('compact/branch-note', { summary, files: changedThere.join(', '), kept: changedThere.length && !code, restored: changedThere.length && code })
          ui.stopSpin()
          ui.print(`${c.faint('✻')} ${c.muted(`summary of the branch left behind (goes with the next message): ${clip(summary.split('\n').find((l) => l.trim()) ?? '', 120)}`)}`)
        } catch (e) {
          ui.stopSpin()
          if (e.name === 'AbortError') throw e
          ui.warn(`no summary: ${e.message}`)
        }
      }
    }
    ui.notice(`${go.edit ? 'edit the message and send it: a new branch' : 'here now'} · the branch left behind stays in /tree`, 8000)
    if (go.edit) this.nextInput = it.task
    if (this.s) this.s.client.lastTokens = 0
    this.save()
  }

  // Built-in commands (/name), then the skills you can type, namespaced as /skill:name so they're
  // easy to tell apart from HeartCode's own commands (and can't clash with them).
  commands() {
    const mine = [...this.skills.values()].filter((k) => k.use === 'me' || k.use === 'both').map((k) => [`/skill:${k.name}`, k.description, true]).sort(byName)
    return [...COMMANDS, ...mine]
  }

  // A command: a built-in "/name", or a skill "/skill:name". A bare "/name" that matches a skill is
  // still caught (slash points it to /skill:name). Anything else starting with "/" (a path like
  // /Users/me/shot.png) is a message for the model.
  isCommand(line) {
    return isCommandLine(line, [...this.skills.keys()])
  }

  help() {
    const mine = this.commands().slice(COMMANDS.length)
    const sections = [...SECTIONS]
    if (mine.length) sections.push(['skills (type /skill:name)', mine])
    sections.push(['keyboard', keysHelp(this.ui.keys, this.cfg?.mouse !== false, Boolean(this.ui.voiceReady?.()))])
    return helpText(sections)
  }

  // "/skill:review focus on tests": the skill's text, arguments filled in, `!command` output added.
  async expandSkill(k, args) {
    let text = fillArgs(k.body, args).replace(/(^|\s)@([\w./-]+)/g, '$1$2') // @file: HeartCode attaches files a message names
    for (const m of [...text.matchAll(/!`([^`]+)`|```!\n([\s\S]*?)```/g)]) {
      const cmd = (m[1] ?? m[2]).trim()
      const ok = await this.ui.confirm(`Run ${c.bold(cmd)} (from /skill:${k.name})?`, 'command')
      const out = ok === true ? (await runCommand(this.root, cmd, { signal: this.signal })).output.trim() : '(not run)'
      log('skill', `/${k.name} ran ${cmd}`)
      text = text.replace(m[0], () => `\n\`\`\`\n$ ${cmd}\n${clip(out, 8000)}\n\`\`\`\n`)
    }
    return text
  }

  // What the screen draws from, pushed to the main thread as it changes (remote-ui.js sync): the status
  // bar's items, the header's folder and session, the plan, the request in flight, helpers and jobs at
  // work, the command names (a command typed is told from a message there)
  uiState() {
    const { ui, chat } = this
    const s = this.s
    return {
      root: this.root,
      title: chat?.title ?? '',
      chatId: chat?.id ?? null,
      num: chat?.num,
      started: Boolean(chat?.messages?.length),
      skills: [...this.skills.keys()],
      commands: this.commands(),
      status: this.statusData(),
      todos: chat?.todos ?? null,
      inFlight: s?.client.inFlight ?? null,
      model: s?.client.model ?? null,
      helpers: [...ui.helpers].map(([k, v]) => [k, { model: v.model, what: v.what, role: v.role }]),
      jobs: [...ui.jobs.values()].map((j) => ({ n: j.n, kind: j.kind, level: j.level, provider: j.provider, model: j.model, now: j.now, nums: jobNumbers(j) })),
    }
  }
  // The lists the menu under the prompt asks for (main thread, host.js suggest): the models for /select_model
  // and /workers, the project's files for @
  async menu(kind) {
    if (kind === 'files') return { files: await listFilesAsync(this.root).catch(() => []) }
    const mine = this.myModels()
    const twice = (m) => mine.filter((t) => t.model === m).length > 1
    // a model named like the word (flm's "auto") is given with its provider: "auto" alone is back to auto
    const models = mine.map((t, i) => ({ value: twice(t.model) || isAuto(t.model) ? `${t.provider} ${t.model}` : t.model, desc: this.modelDesc(t, i) }))
    return {
      models,
      workers: [{ value: 'all', desc: 'none picked: the orchestrator does everything' }, { value: 'orchestrator', desc: "only the orchestrator's model(s) do the jobs" }],
      auto: this.orchestrating() ? 'HeartCode picks the orchestrator: the best of yours' : 'your whole list, in its order',
    }
  }

  // The status bar's items, each rendered (or null when it doesn't apply), and the rows cfg.statusBar
  // asks for; the main thread lays them out to the screen's width (statusbar.js). '' : no bar; { msg }:
  // one dim line.
  statusData() {
    const { cfg, ui } = this
    if (cfg.statusBar === false) return '' // turned off: no status bar at all
    if (!cfg.providers[cfg.provider] || !cfg.model) return { msg: 'no model · /settings to choose one' }
    const rot = this.s?.client.rotation
    const now = this.inUse() // the model list's one in use; never one of a provider that's off
    if (!now) return { msg: 'the providers of all the models are off · /settings to switch one on' }
    const count = this.sessionModels().length
    // the model answering now; a yellow "↻" before it when it's a fallback (rotated to after one failed)
    const rotated = rot && rot.at > 0
    const name = rotated ? c.warn('↻ ' + modelName(now.provider, now.model)) : c.info(modelName(now.provider, now.model))
    const model = this.orchestrating()
      ? `${c.muted('orchestrator')} ${name} ${c.faint(cfg.orchestrators?.length ? `(${count} picked · ${Array.isArray(this.own?.orchestrators) ? 'this folder' : 'every project'})` : '(auto)')}${cfg.workers === 'orchestrators' ? c.faint(' · workers: the orchestrator') : cfg.workers?.length ? c.faint(` · workers: ${this.workers().length} picked`) : ''}`
      : count === 1 ? name : cfg.session ? `${name} ${c.faint(`(${count} chosen)`)}` : `${c.muted('auto')} ${c.faint('(')}${name}${c.faint(')')} ${c.faint(`(${count} models)`)}`
    const key = `${now.provider}/${now.model}`
    // its saved profile, else what models.dev says (or the usual guess): the context is shown before the first message too
    if (this.profileKey !== key) [this.profileKey, this.profile] = [key, this.s?.profile ?? ((cl) => loadProfile(cl) || profileFrom(cl, limitsOf(now.provider, cl.baseUrl, now.model)))(this.client(now.provider, now.model))]
    const profile = this.s?.profile ?? this.profile
    const strat = profile && (this.s?.strat ?? strategy(profile, cfg))
    // each item, rendered (or null when it doesn't apply)
    const parts = {
      provider: c.brand('●'), // the provider is in the model's name: "local/qwen4…"
      model,
      mode: strat && strat.actions !== 'tools' ? c.muted('no tools') : null, // what it can do: known once it's been asked
      thinking: strat?.thinking ? c.think(`thinking${cfg.effort ? ` · ${cfg.effort}` : ''}`) : null, // the effort only when it was set
      images: strat?.vision ? c.muted('images') : null,
      ctx: null,
      tps: null,
      cost: null,
      autocompact: cfg.autoCompact === false ? c.faint('auto-compact off') : null,
      worktree: this.worktree ? c.info(`⎇ ${this.worktree.branch}`) : null,
      background: runningJobs(this.root).length ? c.info(`⚙ ${runningJobs(this.root).length} running`) + c.faint(' Alt+B') : null,
      update: this.installed ? c.green(`⬆ ${this.installed}`) + c.faint(' /update') : this.update?.newer ? c.green(`⬆ ${this.update.latest}`) + c.faint(' /update') : null,
      // the workers at work now (the orchestrator's jobs, or helpers): their models
      jobs: ui.helpers?.size ? `${c.job(`${ui.helpers.size} job${ui.helpers.size === 1 ? '' : 's'}`)} ${c.faint([...ui.helpers.values()].map((h) => { const [p, ...m] = String(h.model ?? '').split('/'); return modelName(p, m.join('/'), 28) }).join(', '))}` : null,
      permissions: { all: c.green('runs everything'), commands: c.yellow('asks before commands'), ask: c.yellow('asks before changes'), plan: c.info('plan mode') }[ui.permission] + (Object.keys(ui.overrides ?? {}).length ? c.faint(' +switches') : ''),
    }
    if (strat) {
      const used = this.s?.client.lastTokens || this.estimate(strat.ratio ?? 1) // a resumed chat before its first request: estimated (null while it's counted)
      const pct = Math.round((used / strat.context) * 100)
      const paint = pct >= 80 ? c.red : pct >= 50 ? c.yellow : c.green
      const guess = strat.contextSure ? '' : '~' // not said by the server: assumed, and growing as bigger requests work
      if (used != null && !this.s?.client.cli) parts.ctx = `${c.faint('ctx')} ${paint(`${kTokens(used)}/${guess}${kTokens(strat.context)}`)} ${c.faint(`${pct}%`)}` // a coding CLI keeps its own
      const tps = this.s?.client.tps
      if (tps) parts.tps = `${c.muted(String(tps))} ${c.faint('tok/s')}`
      const hit = this.s?.client.cacheHit // the last request's share read from the provider's cache (when it says)
      if (hit !== undefined) parts.cache = `${c.faint('cache')} ${(hit >= 50 ? c.ok : hit > 0 ? c.warn : c.faint)(`${hit}%`)}`
      if (this.chat.usage?.priced) parts.cost = c.muted(money(this.chat.usage.cost))
    }
    return { parts, layout: Array.isArray(cfg.statusBar) && cfg.statusBar.length ? cfg.statusBar : null }
  }

  client(name, model) {
    const p = this.cfg.providers[name]
    return new Client({ baseUrl: p.baseUrl, apiKey: p.apiKey, model, provider: name })
  }


  // With nothing configured, use a local server if one is running.
  async detectLocal() {
    for (const url of LOCAL_SERVERS) {
      try {
        const models = await new Client({ baseUrl: url }).listModels(800)
        const name = providerName(url)
        this.cfg.providers[name] = { baseUrl: url }
        this.cfg.adhoc = name
        this.cfg.provider = name
        this.cfg.model ??= models[0]
        this.lists[name] = models
        return true
      } catch {}
    }
    return false
  }

  // The Session for the current provider and model, or null (after saying how to set one up).
  async session() {
    if (this.s) return this.s
    const { ui, cfg } = this
    if (!Object.keys(cfg.providers).length) await this.detectLocal()
    if (!cfg.providers[cfg.provider]) {
      if (!Object.keys(cfg.providers).length) ui.print(HOWTO)
      else ui.print(NO_MODELS)
      return null
    }
    if (!cfg.model) {
      ui.print(NO_MODELS)
      return null
    }
    // this session's models (a set you chose, else your list), first one whose provider is on
    const start = this.sessionModels()[0]
    if (!start) {
      ui.print(ALL_OFF)
      return null
    }
    const { client, profile, strat } = await this.engine(start.provider, start.model, ui, this.signal)
    this.s = new Session({ client, profile, strat, root: this.root, ui, chat: this.chat }) // details: the status bar
    this.s.autoCompact = cfg.autoCompact !== false
    this.s.onTurn = () => this.save()
    this.useRotation()
    Object.assign(this.s, { noFormat: cfg.format === false, noLsp: cfg.lsp === false })
    Object.assign(this.s, { mcp: this.mcp, memory: this.memory, skills: this.skills, director: this.director })
    this.s.team = () => this.team() // your other models: a job this one can't do goes to one of them
    this.s.engineFor = (t) => this.engine(t.provider, t.model, ui, undefined, { quiet: true })
    // A model's context window, read from its saved profile (no probe, no network): so the agent can
    // see, before compacting, whether another model in the list has room for the whole conversation.
    this.s.windowOf = (t) => {
      try {
        const cl = this.client(t.provider, t.model)
        const profile = loadProfile(cl) || profileFrom(cl, limitsOf(t.provider, cl.baseUrl, t.model))
        return strategy(profile, cfg).context || 0
      } catch {
        return 0
      }
    }
    if (this.allowTools?.length) this.s.allowTools = toolNames(this.allowTools) // headless --allowedTools
    if (this.denyTools?.length) this.s.denyTools = toolNames(this.denyTools)
    if (this.orchestrating()) {
      // it plans, reads and checks; workers change files and run commands (orchestrator.js)
      this.s.userDeny = this.s.denyTools ?? new Set()
      // the only model there is: it may make a small change itself (at most 2 files, 60 lines) instead of a job for itself
      const ws = this.workers()
      this.s.solo = ws.length <= 1 && (!ws.length || (ws[0].provider === client.provider && ws[0].model === client.model))
      this.s.denyTools = new Set([...this.s.userDeny, ...ORCHESTRATOR_DENY.filter((t) => !(this.s.solo && ['write_file', 'edit_file', 'apply_patch'].includes(t)))])
      this.s.orchestrator = { pool: () => this.workers().map((t) => ({ ...t, ...this.abilities(t) })) } // workers: the ones /workers picked, else the orchestrator's own model(s)
    }
    if (this.cfg.maxTurns) this.s.maxTurns = this.cfg.maxTurns
    this.s.effortChosen = Boolean(this.cfg.effort) // an effort you set (settings, --effort) is every request's; else a job's level sets it
    log('session', `${cfg.provider} · ${cfg.model} at ${client.baseUrl}`, { strategy: this.s.strat, effort: client.effort })
    return this.s
  }

  // The session's models as a rotation on the client: this session's set (sessionModels), then
  // --fallback-model's. One model: no rotation.
  useRotation() {
    const { cfg } = this
    const seen = new Set()
    const list = [...this.sessionModels(), ...(cfg.fallbacks ?? [])]
      .filter((t) => cfg.providers[t.provider] && t.model && !seen.has(`${t.provider}/${t.model}`) && seen.add(`${t.provider}/${t.model}`))
      .map((t) => ({ ...t, baseUrl: cfg.providers[t.provider].baseUrl, apiKey: cfg.providers[t.provider].apiKey }))
    this.s?.client.setRotation(list, cfg.rotation ?? {})
  }

  async use(name, model) {
    Object.assign(this.cfg, { provider: name, model })
    this.s = null
    if (name !== this.cfg.adhoc) saveConfig(this.cfg)
    this.ui.print(`${c.green('using')} ${name} · ${c.cyan(model)}`)
    await this.session()
  }

  // Your other models (not the one in use), in your order, and what each can do, from its saved
  // profile or models.dev: nothing is sent to them to find out.
  team() {
    // helpers use this session's models (the set you chose, else your list), minus the one in use —
    // so a pinned single model gives no team, and a chosen set keeps helpers within it
    const now = this.s?.client.rotation?.list[this.s.client.rotation.at] ?? this.sessionModels()[0]
    // asked for several times a step (the system prompt, the tool list, helpers, reviews): built once
    // in a moment for the same model (each build reads files and ranks every model)
    const key = `${now?.provider}/${now?.model}/${this.orchestrating()}`
    if (this.teamMemo?.key === key && this.teamMemo.cfg === this.cfg && Date.now() - this.teamMemo.at < 2000) return this.teamMemo.list.slice()
    const tested = readJson(path.join(HOME, 'model-tests.json'), {}) // the settings page's tests
    // the workers take side jobs too (one list for both modes: see sideModels); who gets a
    // job is picked by tests, rankings and the track record (no helper picks or job tags of your own)
    const list = this.sideModels() // see there: none picked, the orchestrator's own models; manual: this session's (one model: none besides it)
      .filter((t) => !(t.provider === now?.provider && t.model === now?.model))
      .map((t) => ({ ...t, ...this.abilities(t), jobs: undefined, ms: tested[`${t.provider}/${t.model}`]?.ms, price: priceOf(t.provider, this.cfg.providers[t.provider]?.baseUrl, t.model), auto: this.cfg.helpersAuto === true })) // price: models.dev's, $ per million tokens // jobs: ticked as a helper on Your models (what for); ms: how fast it answered its test; auto: helpers picked for you (a job goes to the fastest that's good at it)
      .sort(this.byScore()) // best-ranked first
    this.teamMemo = { key, cfg: this.cfg, at: Date.now(), list }
    return list.slice()
  }

  // Helpers in order: the best placed in LMArena's rankings first (its best share of a list: #5 of 200
  // is 2.5%), across coding, web apps, long real tasks and hard prompts, moved by the track record;
  // models not in them after, in your list's order. A small model early in your list isn't who looks
  // at a screenshot.
  byScore() {
    const data = loadRankings()
    const share = new Map()
    const of = (t) => {
      const k = `${t.provider}/${t.model}`
      if (!share.has(k)) share.set(k, scoreOf(t.model, data))
      return share.get(k)
    }
    return (a, b) => byRecord({ t: a, score: of(a) }, { t: b, score: of(b) }) // Infinity (not ranked) last; ties keep your order (record.js)
  }

  // What a model can do, from its saved profile or models.dev (guessed: neither knows it).
  abilities(t) {
    const cl = this.client(t.provider, t.model)
    const p = loadProfile(cl) || profileFrom(cl, limitsOf(t.provider, cl.baseUrl, t.model))
    const st = strategy(p)
    const k = limitsOf(t.provider, cl.baseUrl, t.model) ?? {} // models.dev: hearing audio, making images (nothing to set by hand: only what it says)
    return { tools: st.actions === 'tools', images: st.vision, audio: Boolean(k.audio), makesImages: Boolean(k.makesImages), thinking: st.thinking, context: st.context, guessed: p.source === 'assumed' && !p.set }
  }

  // A row of the model lists (the picker, the /select_model suggestions): "openrouter · #1 · in use · tools · 1M".
  modelDesc(t, i) {
    return `${t.provider} · #${i + 1}${i === 0 ? ' · in use' : ''} · ${this.canText(t)}`
  }

  // "tools · images · thinking · 1M", for the model lists.
  canText(t) {
    const a = this.abilities(t)
    return [a.tools ? 'tools' : 'no tools', a.images && 'images', a.thinking && 'thinking', (a.guessed ? '~' : '') + kTokens(a.context)].filter(Boolean).join(' · ')
  }

  // Your models, in order: this one (#1), then the fallbacks (chosen on /settings, where every
  // provider's whole list is).
  // The model answering now: the model list's current one, the session's, or (none yet) the one it
  // will start with: the first of yours whose provider is on (a model given for this run: that one).
  // What the screen shows as "the model": never one of a provider that's switched off.
  inUse() {
    const { cfg } = this
    const rot = this.s?.client.rotation
    if (rot) return rot.list[rot.at]
    if (this.s) return { provider: this.s.client.provider, model: this.s.client.model }
    return this.sessionModels()[0] ?? null
  }

  // your list has models, but the providers of all of them are switched off
  allOff() {
    return !this.cfg.session && this.myModels(true).length > 0 && !this.myModels().length
  }

  // all: also the ones of a provider switched off (on the settings page), which are skipped otherwise
  myModels(all = false) {
    const { cfg } = this
    const seen = new Set()
    return [{ provider: cfg.provider, model: cfg.model }, ...(cfg.rotation?.then ?? [])].filter((t) => cfg.providers[t.provider] && (all || !cfg.providers[t.provider].off) && t.model && !seen.has(`${t.provider}/${t.model}`) && seen.add(`${t.provider}/${t.model}`))
  }

  // The models THIS session uses: the set you chose with /select_model (cfg.session, session-local),
  // else your whole list. One model: no rotation (pinned). Several: it rotates among just those.
  sessionModels(all = false) {
    const { cfg } = this
    if (this.orchestrating() && !all) return this.orchestratorModels()
    if (!cfg.session) return this.myModels(all)
    const seen = new Set()
    return cfg.session.filter((t) => cfg.providers[t.provider] && (all || cfg.pinned || !cfg.providers[t.provider].off) && t.model && !seen.has(`${t.provider}/${t.model}`) && seen.add(`${t.provider}/${t.model}`))
  }

  // Alt+B, /background: the background commands' logs in a dialog, one at a time with a tab each.
  // ←/→ (or a click on a tab): another one; ↑/↓, PgUp/PgDn, the wheel: back in its log (End: the
  // newest again); K twice: stop it and close its tab; A: the stopped ones too; Esc or Alt+B: closed.
  toggleJobs(on = !this.jobsShown) {
    const { ui } = this
    if (!on) return ui.setDialog(null)
    this.jobsShown = true
    const ERROR = /\b(error|errors|failed|fail|exception|traceback|panic|fatal)\b/i
    // running ones only (and any that stop while it's open); A: the stopped and finished ones too
    let showAll = false
    const live = new Set()
    const jobs = () => {
      for (const j of runningJobs(this.root)) live.add(j.id) // a command's leftover that's gone counts as stopped
      const list = listJobs(this.root)
      return showAll ? list : list.filter((j) => live.has(j.id))
    }
    const current = () => jobs().find((j) => j.id === this.jobTab) ?? jobs().findLast((j) => !j.exited) ?? jobs().at(-1)
    let spots = [] // where each tab is on its row: { from, to, id }
    let back = 0 // lines scrolled back from the newest (0: following it)
    let page = 10
    let armed = 0 // K pressed once, when
    let said = '' // a line for the footer (K's question)
    const go = (d) => {
      const all = jobs()
      if (!all.length) return
      this.jobTab = all[(all.indexOf(current()) + d + all.length) % all.length].id
      back = 0
    }
    const kill = () => {
      const job = current()
      if (!job) return
      if (Date.now() - armed > 2500) return (armed = Date.now()), (said = `Press K again to ${job.exited ? 'close' : 'stop and close'} #${job.id}`)
      armed = 0
      said = ''
      const all = jobs()
      const next = all[all.indexOf(job) + 1] ?? all[all.indexOf(job) - 1]
      removeJob(job)
      ui.print(c.dim(`${job.exited ? 'closed' : 'stopped'} #${job.id} ${clip(job.command, 80)}`))
      if (!next) return this.toggleJobs(false)
      this.jobTab = next.id
      back = 0
    }
    ui.setDialog({
      title: 'Background commands',
      toggle: 'background_log', // Alt+B closes it too
      close: () => (this.jobsShown = false),
      key: (key) => {
        if (key.name !== 'k') (armed = 0), (said = '')
        if (key.name === 'left' || key.name === 'right') return go(key.name === 'left' ? -1 : 1)
        if (key.name === 'up' || key.name === 'down') return (back = Math.max(0, back + (key.name === 'up' ? (key.wheel ? 3 : 1) : key.wheel ? -3 : -1)))
        if (key.name === 'pageup' || key.name === 'pagedown') return (back = Math.max(0, back + (key.name === 'pageup' ? page : -page)))
        if (key.name === 'end') return (back = 0)
        if (key.name === 'home') return (back = 1e6)
        if (key.name === 'k' && !key.ctrl && !key.meta) return kill()
        if (key.name === 'a' && !key.ctrl && !key.meta) return (showAll = !showAll), (back = 0)
      },
      click: (col, row) => {
        const hit = row === 0 && spots.find((t) => col >= t.from && col < t.to)
        if (hit) (this.jobTab = hit.id), (back = 0)
      },
      draw: (w, h) => {
        const all = jobs()
        const ended = listJobs(this.root).length - all.length // stopped or finished, not shown
        if (!all.length) return ['', ...wrapWords('Nothing runs in the background. The model starts servers and watchers there.', w - 2).map((l) => `  ${c.faint(l.trim())}`), '', `  ${c.faint(`${ended ? `A show ${ended} stopped · ` : ''}Esc close`)}`]
        const job = current()
        this.jobTab = job.id
        // the tabs, scrolled so the one shown is on screen
        const label = (j) => ` ${j.exited ? '○' : '●'} #${j.id} ${clip(j.command.replace(/\s+/g, ' '), 18)} `
        let first = 0
        while (first < all.indexOf(job) && all.slice(first, all.indexOf(job) + 1).reduce((n, j) => n + width(label(j)) + 1, 0) > w - 2) first++
        spots = []
        let x = 1
        let bar = ' '
        for (const j of all.slice(first)) {
          const lw = width(label(j))
          if (x + lw > w - 2) break
          spots.push({ from: x, to: x + lw, id: j.id })
          bar += (j === job ? `\x1b[7m${c.brand(c.bold(label(j)))}\x1b[27m` : j.exited ? c.faint(label(j)) : c.muted(label(j))) + ' '
          x += lw + 1
        }
        const hidden = all.length - spots.length
        page = Math.max(1, h - 6)
        const n = h - 5 // tabs, a rule, the command, (the log), a rule, the keys
        const lines = tailLines(job, n + back + 2000) // enough to scroll back through
        back = Math.min(back, Math.max(0, lines.length - n))
        const shown = lines.slice(Math.max(0, lines.length - n - back), lines.length - back)
        const state = job.exited ? c.yellow(`exited with ${job.code}`) : c.green('running')
        const where = back ? c.yellow(` · ${back} line${back > 1 ? 's' : ''} back (End: the newest)`) : ''
        return [
          bar + (hidden ? c.faint(` +${hidden} more`) : ''),
          c.ghost('─'.repeat(w)),
          ` ${c.bold(clip(job.command, Math.max(10, w - 2 - width(`  · ${state} · ${ranFor(job)}${where}`.replace(/\x1b\[[0-9;]*m/g, '')))))} ${c.faint('·')} ${state} ${c.faint(`· ${ranFor(job)}`)}${where}`, // the command, as much as the rest leaves room for
          ...Array.from({ length: n }, (_, i) => (shown.length ? (shown[i] === undefined ? '' : ` ${ERROR.test(shown[i]) ? c.red(shown[i]) : c.muted(shown[i])}`) : i ? '' : ` ${c.faint('(no output yet)')}`)),
          c.ghost('─'.repeat(w)),
          ` ${said ? c.yellow(said) : c.faint(`${all.length > 1 ? '←/→ another one · ' : ''}↑/↓ PgUp/PgDn scroll · K ${job.exited ? 'close' : 'stop'} it · ${showAll ? 'A running only' : ended ? `A show ${ended} stopped` : ''}${showAll || ended ? ' · ' : ''}Esc close`)}`,
        ]
      },
    })
  }

  // Use a chosen set of models for this session: one pins it (no rotation), several rotate among
  // just those. Remembered for this folder (.heartcode/models.json); the saved ranking is untouched.
  // later: chosen while a task works; it goes on with its models, yours from the next message.
  async setSession(list, later = false, slot = this.slot()) {
    const { cfg } = this
    const orch = slot === 'orchestrators'
    const apply = () => {
      ;(this.own ??= {})[slot] = list // this project's own pick; the global ones (the settings page) stay
      this.applyPicks()
      this.saveProjectModels()
      this.s = null
    }
    const msg = slot === 'workers' && list === 'orchestrators'
      ? `${c.green('workers')} ${c.dim("· only the orchestrator's model(s) do the jobs in this folder (/workers none: the orchestrator does everything)")}`
      : slot === 'workers'
      ? `${c.green('workers')} ${c.cyan(list.map((t) => t.model).join(', '))} ${c.dim('· only these take jobs in this folder (/workers none: the orchestrator does everything)')}`
      : orch
      ? `${c.green('orchestrator')} ${c.cyan(list.map((t) => t.model).join(', '))} ${c.dim(list.length === 1 ? '· for this folder (workers: any of your models)' : '· in this order, the next when one fails (workers: any of your models)')}`
      : list.length === 1 ? `${c.green('using')} ${c.cyan(list[0].model)} ${c.dim('· pinned for this folder')}` : `${c.green(`using ${list.length} models for this folder`)}: ${c.cyan(list.map((t) => t.model).join(', '))}`
    if (later) return this.later.push(apply), this.ui.print(`${msg} ${c.dim('· from the next message')} ${PROJECT_ONLY}`)
    apply()
    this.ui.print(`${msg} ${PROJECT_ONLY}`)
    await this.session()
  }

  // Back to auto: your whole list again (#1, then the next when one fails), following the saved
  // ranking. The folder's remembered choice is cleared.
  async auto(later = false, slot = this.slot()) {
    const { cfg } = this
    const apply = () => {
      delete (this.own ?? {})[slot]
      this.applyPicks()
      this.saveProjectModels()
      this.s = null
    }
    const n = this.myModels().length
    const global = (cfg.picks?.[slot] === 'orchestrators' || cfg.picks?.[slot]?.length) && c.dim(' · your global picks from the settings page again')
    const msg = global ? `${c.green(slot === 'session' ? 'models' : slot)}${global}` : slot === 'workers' ? `${c.green('workers')} ${c.dim('· none picked: the orchestrator does everything')}` : slot === 'orchestrators' ? `${c.green('orchestrator')} ${c.dim('auto · the best of yours for it, the next when one fails')}` : `${c.green('using')} ${c.dim('auto')} ${c.cyan(`(${n} model${n === 1 ? '' : 's'})`)}`
    if (later) return this.later.push(apply), this.ui.print(`${msg} ${c.dim('· from the next message')} ${PROJECT_ONLY}`)
    apply()
    this.ui.print(`${msg} ${PROJECT_ONLY}`)
    await this.session()
  }

  // The picker: tick the models for this session — one pins it, several rotate among them, all of
  // them (or none) is the same as auto (your whole list). "auto" is the first entry.
  async chooseModel(filter = '', later = false, slot = this.slot()) {
    const { ui, cfg } = this
    const mine = this.myModels()
    if (!mine.length) {
      if (!Object.keys(cfg.providers).length && (await this.detectLocal())) return this.session()
      return ui.print(NO_MODELS)
    }
    const key = (t) => `${t.provider}/${t.model}`
    const orch = slot === 'orchestrators'
    const workers = slot === 'workers'
    const now = cfg[slot]
    const chosen = new Set((Array.isArray(now) ? now : orch || workers ? [] : mine).map(key)) // pre-ticked: this session's set, or all (auto); the orchestrator's or workers' pick, or none (auto: tick the ones you want)
    // under their providers (in the order the list first reaches each), each folded but the one in use
    const order = [...new Set(mine.map((t) => t.provider))]
    const items = mine.map((t, i) => ({ label: t.model, t, group: t.provider, checked: chosen.has(key(t)), desc: this.modelDesc(t, i).replace(`${t.provider} · `, '') })).sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
    // first, standing alone: back to auto (Enter on it, whatever is ticked)
    const same = { label: 'the orchestrator', only: true, same: true, desc: `only the orchestrator's model(s) do the jobs${now === 'orchestrators' ? ' · in use' : ''}` }
    const auto = workers ? { label: 'all', only: true, auto: true, desc: `none picked: the orchestrator does everything${now ? ' · forgets what this folder picked' : ' · in use'}` } : { label: 'auto', only: true, auto: true, desc: orch ? `HeartCode picks the best of yours to orchestrate, the next when one fails${now ? ' · forgets what this folder picked' : ' · in use'}` : `the whole list, in its order (${mine.length} model${mine.length === 1 ? '' : 's'})${cfg.session ? ' · forgets what this folder picked' : ' · in use'}` }
    const guessed = mine.some((t) => this.abilities(t).guessed) ? "\n~128k and the like: the window's size is a guess (models.dev doesn't list the model)" : ''
    const open = [...new Set((Array.isArray(now) ? now : [this.sessionModels()[0] ?? mine[0]]).map((t) => t.provider))]
    const picked = await ui.pick(workers ? 'Workers for this folder' : orch ? 'Orchestrator model(s) for this folder' : 'Models for this session', [auto, ...(workers ? [same] : []), ...items], { filter, multi: true, fold: { open }, body: workers ? `Only the ones you tick take the orchestrator's jobs (the best of them for each job). Type to filter ("uncensored"), Alt+A ticks all it shows. Or all.${guessed}` : orch ? `The orchestrator plans and checks; workers (any of your models) do the jobs. Tick one to use it, several for it to go on to the next when one fails, or auto.${guessed}` : `Tick several to rotate among them, one to pin it, or choose auto.${guessed}` })
    if (!picked) return
    if (picked.some((it) => it.same)) return this.setSession('orchestrators', later, slot)
    if (picked.some((it) => it.auto)) return this.useAuto(later, slot)
    let list = picked.map((it) => it.t)
    // Enter on a model while others are ticked (all of them, on auto): just that one, or the ticked ones?
    const at = picked.cursor?.t
    if (at && !(list.length === 1 && list[0] === at)) {
      const n = list.length
      const which = await ui.pick(`Use ${at.model} (${at.provider}), or the ${n} ticked?`, [
        { label: `Just ${at.model}`, desc: `from ${at.provider} · pinned to it`, just: true },
        { label: n >= mine.length ? `All ${n} (auto)` : `The ${n} ticked`, desc: n >= mine.length ? 'the whole list, in its order' : 'rotating among them' },
      ], { quiet: true })
      if (!which) return
      if (which.just) list = [at]
    }
    return list.length >= mine.length && slot === 'session' ? this.useAuto(later, slot) : this.setSession(list, later, slot)
  }

  // "/select_model a, b, c": use those models this session (one pins, several rotate). One model:
  // "model", "provider model" or "provider/model". "/select_model auto": your whole list. No
  // argument: the picker.
  // /select_model (and /mode, /workers) on the full screen: one screen for the mode, the orchestrator's and the
  // workers' models (manual mode: the models that answer), saved for this folder or for every project (ui.js
  // selectModels). focus: the part the cursor starts on. Enter saves what's on the screen.
  async selectModels(focus = null, later = false) {
    const { ui, cfg } = this
    const mine = this.myModels()
    if (!mine.length) {
      if (!Object.keys(cfg.providers).length && (await this.detectLocal())) return this.session()
      return ui.print(NO_MODELS)
    }
    const key = (t) => `${t.provider}/${t.model}`
    const ok = new Set(mine.map(key))
    const keysOf = (v) => (v === 'auto' || v === 'orchestrators' ? v : Array.isArray(v) && v.some((t) => ok.has(key(t))) ? v.map(key).filter((k) => ok.has(k)) : null)
    const g = cfg.picks ?? {}
    const own = this.own ?? {}
    const names = (v) => v.map((k) => k.slice(k.indexOf('/') + 1)).join(', ')
    const says = (slot, v) => (Array.isArray(v) ? names(v) : v === 'orchestrators' ? "the orchestrator's" : { orchestrators: 'the best of yours', workers: 'none: the orchestrator does everything', session: 'your whole list' }[slot])
    const used = this.inUse()
    const home = os.homedir()
    const where = home && this.root.startsWith(home) ? '~' + this.root.slice(home.length) : this.root
    const global = { mode: g.mode === 'manual' ? 'manual' : 'orchestrator', ...Object.fromEntries(['orchestrators', 'workers', 'session'].map((k) => [k, keysOf(g[k])])) }
    const r = await ui.selectModels({
      where,
      mode: this.orchestrating() ? 'orchestrator' : 'manual',
      focus,
      models: mine.map((t, i) => ({ key: key(t), provider: t.provider, model: t.model, desc: this.modelDesc(t, i).replace(`${t.provider} · `, ''), current: Boolean(used && key(t) === key(used)) })),
      saved: { folder: { mode: own.mode ?? null, ...Object.fromEntries(['orchestrators', 'workers', 'session'].map((k) => [k, keysOf(own[k])])) }, global },
      globalSays: Object.fromEntries(['orchestrators', 'workers', 'session'].map((k) => [k, says(k, global[k])])),
    })
    if (!r) return ui.print(c.dim('cancelled'))
    const listOf = (v) => (Array.isArray(v) ? v.map((k) => mine.find((t) => key(t) === k)).filter(Boolean) : v)
    const values = Object.fromEntries(Object.entries(r.values ?? {}).map(([k, v]) => [k, Array.isArray(v) && !v.length ? 'auto' : listOf(v)])) // "choose" with none ticked: HeartCode picks
    const apply = () => {
      if (r.scope === 'global') {
        const p = { ...(cfg.picks ?? {}) }
        for (const [k, v] of Object.entries(values)) v === 'auto' || v === 'global' ? delete p[k] : (p[k] = typeof v === 'string' ? v : v.map((t) => ({ provider: t.provider, model: t.model })))
        r.mode === 'manual' ? (p.mode = 'manual') : delete p.mode
        cfg.picks = p
        saveConfig(cfg)
      } else {
        const o = (this.own ??= {})
        for (const [k, v] of Object.entries(values)) v === 'global' ? delete o[k] : (o[k] = v)
        if (r.mode !== (this.orchestrating() ? 'orchestrator' : 'manual')) o.mode = r.mode // changed here: this folder's own
        this.saveProjectModels()
      }
      this.applyPicks()
      this.s = null
    }
    later ? this.later.push(apply) : apply()
    // what's in force now (or from the next message), in one line
    const eff = (k) => (later ? values[k] : cfg[k])
    const list = (v, slot) => (Array.isArray(v) && v.length ? v.map((t) => t.model).join(', ') : v === 'orchestrators' ? "the orchestrator's" : v === 'global' ? `same as every project (${says(slot, global[slot])})` : { orchestrators: 'HeartCode picks the best', workers: 'none: the orchestrator does everything', session: 'your whole list' }[slot])
    const parts = r.mode === 'manual' ? [`models: ${list(eff('session'), 'session')}`] : [`orchestrator: ${list(eff('orchestrators'), 'orchestrators')}`, `workers: ${list(eff('workers'), 'workers')}`]
    const mineHere = r.scope === 'global' && Object.keys(values).some((k) => (this.own ?? {})[k] !== undefined)
    ui.print(`${c.green('✓')} ${r.scope === 'global' ? 'every project' : where} · ${r.mode} · ${parts.join(' · ')}${later ? c.dim(' · from the next message') : ''}${mineHere ? c.yellow(' · this folder has its own picks, which win here') : ''} ${c.dim('· /select_model to change')}`)
    if (!later) await this.session()
  }

  // /mode orchestrator|manual (or "/select_model mode …"): this folder's mode; none given: asked
  async setMode(v, later = false) {
    const { ui } = this
    v = await choose(ui, 'mode', v, 'How HeartCode works', this.orchestrating() ? 'orchestrator' : 'manual')
    if (!v) return ui.print(c.dim('cancelled'))
    ;(this.own ??= {}).mode = v // this project's own; the global mode is the settings page's
    this.applyPicks()
    this.saveProjectModels()
    this.s = null // the next message starts in this mode
    return ui.print(`${c.dim(v === 'orchestrator' ? 'mode: orchestrator · one model plans and checks, the best of yours does each job (from the next message)' : 'mode: manual · your models answer in turn (/select_model picks them), from the next message')} ${PROJECT_ONLY}`)
  }

  // HeartCode picks for this slot in this folder, whatever the global pick (the orchestrator: the best of yours;
  // workers: none, the orchestrator does everything; manual: your whole list)
  async useAuto(later = false, slot = this.slot()) {
    const apply = () => {
      ;(this.own ??= {})[slot] = 'auto'
      this.applyPicks()
      this.saveProjectModels()
      this.s = null
    }
    later ? this.later.push(apply) : apply()
    this.ui.print(`${c.green(slot === 'orchestrators' ? 'orchestrator' : slot === 'workers' ? 'workers' : 'models')} ${c.dim({ orchestrators: '· HeartCode picks the best of yours', workers: '· none picked: the orchestrator does everything', session: '· your whole list, in its order' }[slot])}${later ? c.dim(' · from the next message') : ''} ${PROJECT_ONLY}`)
    if (!later) await this.session()
  }

  async pickModel(args, later = false, slot = this.slot()) {
    if (!args.length) return this.ui.full ? this.selectModels(slot === 'workers' ? 'workers' : null, later) : this.chooseModel('', later, slot)
    // typed: "mode manual", "workers: a, b", "orchestrator: a", "models: a", "auto" (HeartCode picks), "global" (as every project)
    if (/^mode$/i.test(args[0])) return this.setMode(args[1], later)
    const lead = /^(orchestrators?|workers|models):(.*)$/i.exec(args[0]) // "workers:" (the colon: "/workers orchestrator" is a choice, not this)
    if (lead) {
      slot = /^o/i.test(lead[1]) ? 'orchestrators' : /^w/i.test(lead[1]) ? 'workers' : 'session'
      args = [...(lead[2] ? [lead[2]] : []), ...args.slice(1)]
      if (!args.length) return this.ui.full ? this.selectModels(slot, later) : this.chooseModel('', later, slot)
    }
    if (args.length === 1 && /^global$/i.test(args[0])) return this.auto(later, slot)
    if (slot === 'workers' && /^orchestrators?$/i.test(args.join(' ').trim())) return this.setSession('orchestrators', later, slot)
    if (args.every((a) => isAuto(a) || /^(all|auto|none)$/i.test(a))) return this.useAuto(later, slot)
    const raw = args.join(' ')
    const specs = raw.includes(',') ? raw.split(',').map((x) => x.trim()).filter(Boolean) : [raw]
    const resolve = (spec) => {
      const w = spec.trim().split(/\s+/)
      const tries = [[null, spec.trim()], w.length > 1 && [w[0], w.slice(1).join(' ')], spec.includes('/') && [spec.slice(0, spec.indexOf('/')), spec.slice(spec.indexOf('/') + 1)]].filter(Boolean)
      for (const [name, model] of tries) {
        const hit = this.myModels().find((t) => t.model === model && (!name || t.provider === name))
        if (hit) return hit
      }
      return null
    }
    const found = []
    const missing = []
    for (const spec of specs) (resolve(spec) ? found : missing).push(resolve(spec) ?? spec)
    if (missing.length || !found.length) {
      if (missing.length) this.ui.print(c.dim(`not in the model list: ${missing.join(', ')} · add on /settings`))
      return this.chooseModel(specs.length === 1 ? specs[0] : '', later, slot)
    }
    return this.setSession(found, later, slot)
  }

  listProviders() {
    const { ui, cfg } = this
    const names = Object.keys(cfg.providers)
    if (!names.length) return ui.print(`No providers yet: add one with ${c.cyan('heart settings')}.`)
    for (const n of names) {
      const p = cfg.providers[n]
      const notes = [n === this.inUse()?.provider && c.magenta('● current'), p.off && c.yellow('off'), n === cfg.adhoc && c.dim('this run only')].filter(Boolean).join(' ')
      ui.print(`${c.bold(n.padEnd(14))} ${p.baseUrl}  ${c.dim(mask(p.apiKey))}  ${notes}`)
    }
  }

  // `heart models`: what -m takes, one per line (as \`opencode models\`): "auto" (your list: #1, then
  // the next when one fails; also no -m), then your models as provider/model, #1 first. all: every
  // switched-on provider's models (fetched from each; a provider whose list is off: the ones added by
  // name). A provider switched off isn't listed at all: its models aren't offered anywhere.
  // json: one JSON object on stdout, for other programs:
  //   { "models": [{ "id": "auto", "fallbacks": true }, { "id": "groq/openai/gpt-oss-120b", "provider", "model", "place": 1 }, …],
  //     "providers": [{ "name", "baseUrl", "list": true, "models": ["provider/model", …], "error"? }] }   (--all)
  async listModels(filter = '', { all = false, json = false } = {}) {
    const { ui, cfg } = this
    const match = (id) => id.toLowerCase().includes(filter.toLowerCase())
    if (json) await loadPrices().catch(() => null) // what each model can do (models.dev; kept a day, so usually no request)
    const tested = json ? readJson(path.join(HOME, 'model-tests.json'), {}) : {}
    // what each provider's own model list says a model costs (the settings page keeps the lists, each read
    // from whatever its provider calls it: pricing, cost, input_price…), as $ per million tokens
    const lists = json ? readJson(path.join(HOME, 'model-lists.json'), {}) : {}
    const costOf = (t) => {
      const l = lists[t.provider]
      const pr = l && String(l.baseUrl ?? '').replace(/\/+$/, '') === String(cfg.providers[t.provider]?.baseUrl ?? '').replace(/\/+$/, '') ? l.details?.[t.model]?.price : null
      return pr && (pr.input != null || pr.output != null) ? { input: pr.input ?? null, output: pr.output ?? null } : null
    }
    // with --json, what each of yours can do (its tested profile, what was set by hand, else models.dev, else a guess) and its last test
    const about = (t) => {
      const a = this.abilities(t)
      const r = tested[`${t.provider}/${t.model}`]
      return { tools: a.tools, vision: a.images, thinking: a.thinking, audio: a.audio, imageOutput: a.makesImages, context: a.context ?? null, guessed: a.guessed, cost: costOf(t), test: r ? { works: Boolean(r.ok), ms: r.ms ?? null, ...(r.ok ? {} : { error: r.error ?? null }), at: r.at ?? null } : null }
    }
    const mine = this.myModels().map((t, i) => ({ id: `${t.provider}/${t.model}`, provider: t.provider, model: t.model, place: i + 1, ...(json && about(t)) }))
    const providers = !all ? [] : await Promise.all(Object.entries(cfg.providers).filter(([, p]) => !p.off).map(async ([name, p]) => {
      const out = { name, baseUrl: p.baseUrl, list: p.list !== false, models: [] }
      if (out.list) {
        try {
          out.models = await new Client({ baseUrl: p.baseUrl, apiKey: p.apiKey }).listModels()
        } catch (e) {
          out.error = e.message
        }
      }
      // and the ones added by name, and any of yours it doesn't list (as on the settings page)
      out.models = [...new Set([...out.models, ...(p.models ?? []), ...mine.filter((t) => t.provider === name).map((t) => t.model)])].sort((a, b) => a.localeCompare(b)).map((id) => `${name}/${id}`).filter(match)
      return out
    }))
    const shown = [...(mine.length ? [{ id: AUTO_MODEL, fallbacks: mine.length > 1 }] : []), ...mine].filter((t) => match(t.id))
    if (json) return void process.stdout.write(JSON.stringify({ models: shown, ...(all && { providers }) }, null, 2) + '\n')
    if (!all) {
      if (!mine.length) return ui.print(NO_MODELS)
      return void process.stdout.write(shown.map((t) => t.id + '\n').join(''))
    }
    for (const p of providers) if (p.error) process.stderr.write(`heartcode: can't list ${p.name}'s models: ${p.error}\n`)
    process.stdout.write(providers.flatMap((p) => p.models).map((id) => id + '\n').join(''))
  }
}

// Leaving a --worktree session: nothing changed → it's removed; else you choose (it's kept by default).
async function leaveWorktree(app) {
  const wt = app.worktree
  if (!wt) return
  const st = worktreeState(wt)
  wt.done = true
  if (st.empty) {
    removeWorktree(wt)
    return console.log(c.dim(`worktree ${wt.name}: nothing changed, removed`))
  }
  const what = [st.changes && `${st.changes} uncommitted change${st.changes > 1 ? 's' : ''}`, st.commits && `${st.commits} commit${st.commits > 1 ? 's' : ''}`].filter(Boolean).join(' and ')
  const a = app.ui.question ? await app.ui.question(`worktree ${wt.name} has ${what}. Keep it? [Y/n, or "remove"] `) : ''
  if (/^(n|no|remove)$/i.test(a.trim())) {
    removeWorktree(wt)
    return console.log(c.dim(`removed ${wt.dir} and the branch ${wt.branch}`))
  }
  console.log(`kept ${c.info(wt.dir)} on ${c.info(wt.branch)}\n${c.dim(`continue: heartcode --worktree=${wt.name} · merge: git merge ${wt.branch} (commit in the worktree first) · remove: git worktree remove ${wt.dir}`)}`)
}

// Restarted into a newer HeartCode (app.restart): the tabs open again without asking
const restarted = process.env.HEART_RESTARTED === '1'
delete process.env.HEART_RESTARTED // not passed on to the commands it runs

// Which conversations are open in tabs, per folder (~/.heart/tabs.json), to offer them again.
const TABS_FILE = path.join(HOME, 'tabs.json')
function saveTabs(tabs) {
  const all = readJson(TABS_FILE, {})
  // a tab's own models only when it chose some (/select_model): the list's #1 is everyone's, not the tab's
  all[tabs.root] = { at: tabs.list.indexOf(tabs.at), tabs: tabs.list.map((t) => ({ chat: t.app.chat.id, worktree: t.app.worktree?.name ?? null, ...(t.app.cfg.session?.length && { session: t.app.cfg.session.map(({ provider, model }) => ({ provider, model })) }) })) }
  writeJson(TABS_FILE, all)
}

// Starting in a folder with an earlier session: continue it? With every tab it had open that has a
// message sent (answered or not; a worktree tab if its worktree is still there). A last run with
// nothing sent: nothing to continue. No record of one (sessions from before tabs, or -p): the
// last session here.
async function continueTabs(app, saved) {
  const { ui, tabs } = app
  let open = (saved?.tabs ?? []).map((t, i) => ({ ...t, i, chat: chatInfo(t.chat, app.root) })).filter((t) => t.chat?.count && (!t.worktree || fs.existsSync(t.chat.root)))
  if (!saved) open = listChats(app.root).filter((c) => c.count).slice(0, 1).map((chat) => ({ chat, worktree: null }))
  if (!open.length) return
  const many = open.length > 1
  const newest = open.map((t) => t.chat.updated).sort().at(-1)
  const go = restarted ? { yes: true } : await ui.pick(many ? `Continue where it left off? ${open.length} tabs` : 'Continue the last session here?', [
    { label: many ? `Yes, with its ${open.length} tabs` : 'Yes', desc: `${open.map((t) => `"${t.chat.title}"`).join(', ')} · ${ago(newest)}`, yes: true },
    { label: 'No, start a new session', desc: '/resume finds it later' },
  ], { quiet: true, fixed: true })
  if (!go?.yes) return
  // said at once, drawn before the work starts: the screen is never blank while it opens (each step's
  // time logged, to find what takes long)
  const t0 = Date.now()
  ui.notice(many ? `Opening ${open.length} tabs…` : 'Opening the session…', 0)
  ui.render?.()
  await new Promise((r) => setImmediate(r))
  // this tab takes the first one in this folder; the rest (and worktree ones) open as tabs
  const here = open.find((t) => !t.worktree) ?? null
  if (here) {
    await app.resume(here.chat)
    useModel(app, here) // after: resuming redraws the screen
  }
  log('session', `continued "${here?.chat.title ?? ''}" in ${Date.now() - t0}ms (${app.chat.log?.length ?? 0} screen lines)`)
  const tabOf = new Map(here ? [[here, tabs.at]] : [])
  for (const t of open.filter((x) => x !== here)) {
    try {
      const wt = t.worktree ? createWorktree(app.root, t.worktree) : null
      tabOf.set(t, tabs.add({ root: wt?.cwd ?? app.root, wt, chat: t.chat, model: t }))
    } catch (e) {
      ui.warn(`"${t.chat.title}": ${e.message}`)
    }
  }
  tabs.show(tabOf.get(open.find((t) => t.i === saved?.at)) ?? tabs.list[0])
  log('session', `${open.length} tab${open.length > 1 ? 's' : ''} open again in ${Date.now() - t0}ms`)
}

// A continued tab's own model, as it was (unless its provider is gone: then the current one).
// A continued tab's own models (the ones it chose with /select_model), for that tab only: the
// list's #1 (cfg.provider/model) is never changed here. (Older tabs.json entries have a provider and
// model: that was the list's #1 back then, not the tab's choice, so it's left alone.)
function useModel(app, { session }) {
  const ok = (session ?? []).filter((t) => app.cfg.providers[t?.provider] && !app.cfg.providers[t.provider].off && t.model)
  if (!ok.length) return
  app.cfg.session = ok
  app.s = null
}

const jobClock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`

// The settings page (/settings): on while its dialog is (one at a time).
let settingsPage = null

// The browser, with a page. Windows: its URL handler (cmd's start mangles a URL whose arguments
// it reads as its own, and wants a quoted empty title first).
// The thinking effort asked of a model that thinks: yours, or low when you haven't chosen (many think
// only when asked: then they think a little, and you see it)
const effortOf = (cfg) => cfg.effort ?? 'low'

function openBrowser(url) {
  if (process.env.HEART_NO_BROWSER || overSsh) return // over SSH your browser isn't on this machine
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url]
  spawnSync(cmd, args, { stdio: 'ignore' })
}

// A change of the settings (the settings page, another HeartCode on the same folder, a hand), brought
// into every open tab and run (also -p and ACP) right away: the running task's next request has it
// (the model list's #1, the prompts, hooks, skills, MCP servers…).
function applySettings(apps, cfg, what) {
  const before = themeCodes()
  if (what === 'theme' || what === 'setting:theme') setTheme(cfg.theme)
  if (what === 'prompts') reloadPrompts()
  if (['setting:logs', 'setting:log', 'setting:logRequests', 'setting:logDetail'].includes(what)) useRequestLog(cfg) // each kind of log, on or off now
  if (what === 'setting:logDays') pruneLogs(logDays(cfg))
  if (what === 'setting:trackRecord') useRecords(cfg)
  settingsSeen(what) // the watcher (watchSettings) mustn't take it in a second time
  for (const app of apps) {
    const { ui } = app
    const busy = Boolean(ui.busySince || app.working)
    const now = (fn) => (busy ? app.later.push(fn) : fn())
    if (app.cfg !== cfg) for (const k of ['providers', 'provider', 'model', 'effort', 'theme', 'context', 'autoCompact', 'director', 'format', 'lsp', 'voice', 'rotation', 'statusBar', 'helpers', 'helpersAuto', 'replyStart', 'replyIdle', 'telegram', 'queue', 'mouse', 'permissionSwitches']) app.cfg[k] = cfg[k]
    // a model pinned in this CLI (/select_model) is a session choice: a model/order change on the
    // settings page leaves it alone (only /select_model auto here returns it to the list)
    if (what === 'model' && !app.cfg.session) {
      app.lists = {}
      if (app.s && !(cfg.providers[cfg.provider] && cfg.model)) now(() => ((app.s = null), ui.notice('settings: no model chosen')), 8000)
      else if (app.s && !app.myModels().length) now(() => ((app.s = null), ui.notice('settings: the providers of all the models are switched off')), 8000)
    }
    // your model list: into the running session now, its next request goes to the new #1
    if (['model', 'setting:rotation'].includes(what) && !app.cfg.session && app.s && cfg.providers[cfg.provider] && cfg.model) {
      const was = `${app.s.client.provider} · ${app.s.client.model}`
      app.useRotation()
      const is = `${app.s.client.provider} · ${app.s.client.model}`
      if (is !== was) ui.notice(`settings: ${is} now`, 8000)
    }
    if (what === 'provider') app.lists = {} // its list switched on or off, a model added by name
    if (what === 'setting:permissions' && !ui.noUser) ui.setPermission(cfg.permissions) // -p and ACP keep the mode they were given (--permission-mode, the editor's)
    if (what === 'setting:permissionSwitches' && !ui.noUser) ui.overrides = switchesFor(cfg, app.root)
    if (what === 'setting:picks') app.reloadFolder() // the global picks changed: in force where this project has none of its own
    if (what === 'setting:showThinking' && ui.toggleThinking) ui.toggleThinking(cfg.showThinking === false)
    if (what === 'setting:mouse') ui.setMouse(cfg.mouse !== false)
    if (what === 'setting:statusBar') ui.render?.() // the status bar's layout changed: redraw it now
    if (what === 'setting:effort' && app.s?.strat.thinking) app.s.client.effort = effortOf(cfg)
    if (what === 'setting:autoCompact' && app.s) app.s.autoCompact = cfg.autoCompact !== false
    if (what === 'setting:format' && app.s) app.s.noFormat = cfg.format === false
    if (what === 'setting:lsp' && app.s) app.s.noLsp = cfg.lsp === false
    // the window size, or a model set up or measured on the page: the model in use takes it again
    // from its profile now (it saves its profile as it learns, so it mustn't keep the old one)
    if ((what === 'setting:context' || what === 'profile') && app.s) app.s.client.onUse?.({ provider: app.s.client.provider, model: app.s.client.model })
    if (what === 'mcp' || what === 'skill') app.reload(what, busy)
    if (what === 'prompts' && app.s) app.s.refreshSystem = true // the system prompt, again before the next request
    if (what === 'hooks' && app.s && app.s.hooks !== false) app.s.hooks = loadHooks(app.root)
    if (what === 'keys') ui.keys = { ...DEFAULT_KEYS, ...loadKeys() }
    if (what === 'theme' || what === 'setting:theme') ui.recolor(before, themeCodes(), cfg.theme)
    else ui.render()
  }
  apps[0]?.tabs?.onChange?.() // each tab's model, for next time
}

// Changes saved by another HeartCode, or \`heart settings\` in another terminal, while this one runs:
// taken in as the page's own are (applySettings). config.json: the keys others changed (takeIn; a
// model given for this run with -m stays unless the list's #1 changes); the other files by their
// size and time, and only when this run didn't just apply them itself.
// A model's profile fields a running HeartCode learns itself (context.js, the models.dev lookup); the
// rest of the file is the settings page's.
const LEARNED = ['inputLimit', 'inputLimitAt', 'cutAt', 'tokenRatio', 'largestAccepted', 'rateCap', 'known']
// The settings as they are now, into every HeartCode in this process (watchSettings): run before each
// request too, so a change the file watcher hasn't passed on yet (or never will) is still taken in.
let syncSettings = () => {}
const WATCHED = { 'mcp.json': 'mcp', 'hooks.json': 'hooks', 'keybindings.json': 'keys', 'theme.json': 'theme', models: 'profile', prompts: 'prompts', 'HEARTCODE.md': 'prompts', skills: 'skill' }
const seenStamp = {}
const touched = {} // name → the watcher saw a change in it
let ownProfileAt = 0 // when this run last wrote a profile itself
function settingsSeen(what) {
  if (what === 'profile') ownProfileAt = Date.now()
  for (const [name, w] of Object.entries(WATCHED)) if (w === what || (what === 'setting:theme' && w === 'theme')) (seenStamp[name] = settingsStamp(name)), (touched[name] = false)
}
function watchSettings(apps, cfg) {
  for (const name of Object.keys(WATCHED)) seenStamp[name] = settingsStamp(name)
  const configChanged = () => {
    const whats = new Set(takeIn(cfg).map(whatOf))
    for (const what of whats) applySettings(apps(), cfg, what)
    if (whats.size) log('settings', `taken in from config.json: ${[...whats].join(', ')}`)
  }
  let timer = null
  const check = () => {
    clearTimeout(timer)
    timer = null
    configChanged()
    for (const [name, what] of Object.entries(WATCHED)) {
      const now = settingsStamp(name)
      if (now === seenStamp[name] && !touched[name]) continue
      seenStamp[name] = now
      touched[name] = false
      log('settings', `taken in: ${name} changed`)
      applySettings(apps(), cfg, what)
    }
  }
  syncSettings = check
  try {
    const watcher = fs.watch(HOME, { recursive: true }, (_, file) => {
      const top = String(file ?? '').split(path.sep)[0]
      if (top !== 'config.json' && !WATCHED[top]) return // sessions, logs…: not settings
      if (UNWALKED.has(top)) {
        if (Date.now() - ownProfileAt < 1000) return // this run's own write
        touched[top] = true
      }
      clearTimeout(timer)
      timer = setTimeout(check, 150) // a file written in parts, several files at once: one look
    })
    watcher.on('error', () => {})
    watcher.unref()
  } catch (e) {
    log('settings', `can't watch ${HOME}: ${e.message}`)
  }
}

// After /reset: every tab goes on with what's left (the files as they are now), from the next
// message; the screen in the theme there is now.
function afterReset(apps, level) {
  const fresh = loadConfig()
  useRequestLog(fresh)
  useRecords(fresh)
  const before = themeCodes()
  setTheme(fresh.theme)
  reloadPrompts()
  for (const app of apps) {
    for (const k of Object.keys(app.cfg)) if (!['maxRetries', 'maxTurns', 'mcp', 'adhoc', 'fixed'].includes(k)) delete app.cfg[k]
    Object.assign(app.cfg, fresh)
    const { ui } = app
    ui.permission = fresh.permissions ?? 'all' // not setPermission: that saves it again
    ui.keys = { ...DEFAULT_KEYS, ...loadKeys() }
    app.lists = {}
    const now = (fn) => (ui.busySince ? app.later.push(fn) : fn())
    now(() => {
      app.s = null
      app.reload('mcp')
      app.reload('skill')
      if (level === 'everything') app.memory = new Memory(app.root)
    })
    ui.recolor(before, themeCodes(), fresh.theme)
  }
  apps[0]?.tabs?.onChange?.()
}

// A tab in a worktree closed while other tabs stay open: removed if nothing changed, else kept.
function leaveTabWorktree(app) {
  const wt = app.worktree
  if (!wt) return
  wt.done = true
  const ui = app.tabs.at.ui
  if (worktreeState(wt).empty) return removeWorktree(wt), ui.print(c.dim(`worktree ${wt.name}: nothing changed, removed`))
  ui.print(`${c.dim('kept worktree')} ${c.info(wt.dir)} ${c.dim('on')} ${c.info(wt.branch)} ${c.faint(`· merge: git merge ${wt.branch} (commit in the worktree first)`)}`)
}

// A model's profile: the saved one; else what models.dev says (nothing is sent to the model to
// find out); a model it doesn't know: plain assumptions, until you set it up on the settings page.
async function getProfile(client, ui, quiet = false) {
  let p = loadProfile(client)
  const saved = Boolean(p)
  if (!p) {
    await loadPrices()
    p = profileFrom(client, limitsOf(client.provider, client.baseUrl, client.model)) // not written: it holds nothing models.dev doesn't say (probe.js holdsNothing)
  }
  // one models.dev didn't know when it was saved: looked up again (it may have been added, or the list
  // couldn't be had then)
  if (saved && p.source === 'assumed') {
    await loadPrices()
    const known = limitsOf(client.provider, client.baseUrl, client.model)
    if (known) (p = { ...p, known, source: 'models.dev' }), holdsNothing(p) || writeJson(profilePath(client), p)
  }
  if (p.source === 'assumed' && !quiet) ui.warn(`${client.model} isn't in models.dev: assuming it calls tools and streams, with a ~128k window. Set what it can do on /settings`)
  return p
}

// A setting from its choices: the argument if valid, else a picker. Returns the choice or null.
async function choose(ui, cmd, arg, title, current) {
  if (ARGS[cmd].some(([o]) => o === arg)) return arg
  return (await ui.pick(title, ARGS[cmd].map(([label, desc]) => ({ label, desc, current: label === current }))))?.label ?? null
}

// Fresh sign-in to a remote MCP server: forget the old token, reconnect (opens the browser via
// app.mcp.onSignIn), list its tools. Used by /login_mcp and the settings page's Sign in button.
async function signInMcp(app, name, signal) {
  const sv = app.mcp.get(name)
  if (!sv?.url) throw new Error(`no remote MCP server "${name}"`)
  forget(sv.url)
  sv.stop()
  Object.assign(sv, { token: null, tools: null })
  const tools = await sv.listTools(signal)
  return `signed in to ${name} · ${tools.length} tools`
}

// working: typed while a task works and run beside it (RIGHT_AWAY): no spinner of its own, nothing
// that would end the task's.
async function slash(app, line, working = false) {
  const [cmd, ...args] = line.slice(1).trim().split(/\s+/)
  const { ui, cfg } = app
  const spin = (label) => !working && ui.spinner(label)
  const unspin = () => !working && ui.stopSpin()
  switch (cmd) {
    case 'close_tab':
      return void (await app.closeTab(working))
    case 'exit':
    case 'quit': {
      const n = app.tabs?.list.length ?? 1
      if (n > 1 || working) {
        const go = await ui.pick(`Quit HeartCode?${working ? ' It is still working: that stops.' : ''}${n > 1 ? ` ${n} tabs are open` : ''}`, [
          { label: 'Yes, quit', desc: 'they come back the next time HeartCode starts here', yes: true },
          { label: 'No', desc: 'Alt+W closes just this tab' },
        ])
        if (!go?.yes) return
      }
      if (!working && app.s?.wrapping) {
        ui.spinner('keeping what the last task learned · Ctrl+C twice to quit now')
        await app.s.wrapping
      }
      return 'exit'
    }
    case 'reset': {
      const it = await ui.pick('Reset what?', RESETS.map((r) => ({ label: r.label, desc: r.desc, level: r.level })))
      if (!it) return ui.print(c.dim('nothing reset'))
      const home = process.env.HOME
      const tilde = (f) => (home && f.startsWith(home) ? '~' + f.slice(home.length) : f)
      const files = resetPaths(it.level)
      const what = [...(it.level === 'settings' ? [`the settings in ${tilde(CONFIG_FILE)} (not the providers, keys or model)`] : []), ...files.map(tilde)]
      ui.print(`${c.warn('!')} ${c.bold(`Reset: ${it.label.toLowerCase()}.`)} ${c.muted("This can't be undone. It removes:")}\n${what.length ? what.map((f) => `  ${c.faint('·')} ${f}`).join('\n') : c.faint('  (nothing there yet)')}`)
      const code = resetCode()
      const typed = await ui.ask(`  Type ${c.bold(code)} to reset ${c.dim('(anything else: no)')}: `)
      if (typed?.trim().toUpperCase() !== code) return ui.print(c.dim('not reset'))
      reset(it.level)
      log('reset', it.level, what)
      afterReset(app.tabs ? app.tabs.list.map((t) => t.app) : [app], it.level)
      return ui.print(`${c.ok('✓')} ${c.muted(`reset: ${it.label.toLowerCase()}`)}${it.level === 'settings' ? '' : c.dim(' · add a provider on /settings')}`)
    }
    case 'settings': {
      settingsPage ??= startSettings({ cfg, root: app.root, onLoginMcp: (name) => signInMcp(app, name, null), apply: (what) => applySettings(app.tabs ? app.tabs.list.map((t) => t.app) : [app], cfg, what), onFolder: (root) => (app.tabs ? app.tabs.list.map((t) => t.app) : [app]).filter((a) => a.root === root).forEach((a) => a.reloadFolder()) })
      const { url, local, close } = await settingsPage
      openBrowser(local)
      if (!ui.full) ui.print(`${c.info('↗')} ${c.bold('settings')} ${c.muted(overSsh ? 'open this link in a browser:' : 'opened in the browser:')}\n  ${c.faint(url)}`)
      // a dialog until it's turned off: nothing else meanwhile, in any tab (Esc turns it off too).
      // Not busy meanwhile: what's changed on the page applies at once, here too (opened while a task
      // works: once it's done).
      if (!working) ui.idle()
      if (app.tabs) app.tabs.locked = true
      ui.setMouse(false) // the terminal's own selection for the link: OSC 52 copying fails in some terminals
      try {
        await ui.pick('The settings page is on', [{ label: 'Turn off', desc: 'stops the page and gives HeartCode back' }], { fixed: true, quiet: true, ctrlC: true, body: `${overSsh ? 'Open this link in a browser:' : "It's open in the browser:"}\n${url}\n\nTo copy it, select it with the mouse.\nChanges there apply right away.` })
      } finally {
        ui.setMouse(cfg.mouse !== false)
        if (app.tabs) app.tabs.locked = false
        close()
        settingsPage = null
      }
      return ui.notice('Settings page turned off', 3000) // not a message: above the input, for a moment
    }
    case 'tab': {
      const { tabs } = app
      if (!tabs) return ui.print(c.dim('tabs need the full screen'))
      if (!args[0] || args[0] === 'new') return void tabs.add({ root: app.root })
      if (args[0] === 'worktree') {
        const wt = createWorktree(app.root, args[1] ?? '')
        return void tabs.add({ root: wt.cwd, wt })
      }
      if (/^\d+$/.test(args[0]) && tabs.list[args[0] - 1]) return tabs.show(tabs.list[args[0] - 1])
      return ui.print(`${c.cyan('/tab')} ${c.faint('a new tab ·')} ${c.cyan('/tab worktree')} ${c.muted('[name]')} ${c.faint('a new tab in its own git worktree ·')} ${c.cyan('/tab')} ${c.muted('<1–' + tabs.list.length + '>')} ${c.faint('go to that tab')}`)
    }
    case 'help':
      return ui.showText('Commands and keys', app.help())
    case 'update': {
      if (newer(installedVersion() ?? '0', VERSION)) return void (await app.restart()) // installed while this one ran (another window, another tab): into it
      ui.spinner('asking npm for the newest HeartCode')
      const u = await checkUpdate()
      ui.stopSpin()
      if (!u) return ui.warn("couldn't reach npm to check for a newer HeartCode")
      app.update = u
      ui.render?.()
      if (!u.newer) return ui.print(c.dim(`HeartCode ${u.current} is the newest`))
      const kind = installKind()
      const notes = await whatsNew(u.current, u.latest)
      if (kind === 'git') return ui.showText(`HeartCode ${u.latest} is out (this is ${u.current})`, `${notes || '(no changelog found)'}\n\nThis HeartCode runs from a git checkout (${packageDir}): update it there with git pull.`)
      const cmd = UPDATE_COMMANDS[kind]
      // what changed and the question in one dialog (a question closed the notes before they could be read)
      const go = await ui.pick(`HeartCode ${u.latest} is out (this is ${u.current}). Update now with ${cmd}?`, [{ label: 'Update now', yes: true }, { label: 'Not now' }], { body: notes || '(no changelog found)' })
      if (!go?.yes) return ui.notice('Not updated', 3000)
      ui.spinner(`running ${cmd}`)
      const r = await runCommand(process.cwd(), cmd, { timeout: 300_000 })
      ui.stopSpin()
      if (r.code !== 0) return ui.warn(`the update failed (exit ${r.code}): ${r.output.trim().split('\n').slice(-3).join(' · ')}`)
      app.update = { ...u, newer: false }
      ui.print(`${c.green('✓')} HeartCode ${u.latest} installed ${c.dim('· restarting into it')}`)
      app.installed = u.latest
      if (!(await app.restart())) ui.render?.()
      return
    }
    case 'select_model':
      return app.pickModel(args, working)
    case 'rename': {
      const name = args.join(' ').trim() || (await ui.ask(`  ${c.bold('Name for this session')}: `, { initial: app.chat.name ?? '' }))?.trim()
      if (!name) return ui.print(c.dim('cancelled'))
      app.chat.name = name
      if (app.chat.turns.length) app.save()
      return ui.print(c.dim(`named "${name}"${app.chat.turns.length ? '' : ' (saved with the first message)'}`))
    }
    case 'fork': {
      if (!app.chat.turns.length) return ui.print('Nothing to fork yet.')
      app.save()
      const was = app.chat.id
      app.chat.log = await ui.fullLog()
      app.setChat(forkChat(app.chat))
      adopt(app.root, was, app.chat.id) // its snapshots are the copy's too (they stay when the first session goes)
      app.save()
      return ui.print(c.dim(`forked: now in "${app.chat.name}"; the original (${was}) stays in /resume`))
    }
    case 'export': {
      if (!app.chat.turns.length) return ui.print('Nothing to export yet.')
      let file = args.join(' ').trim()
      if (!file) file = (await choose(ui, cmd, '', 'Export as?')) ?? ''
      if (!file) return
      if (ARGS.export.some(([f]) => f === file)) file = `heartcode-${app.chat.id}.${file}`
      const format = /\.html?$/i.test(file) ? 'html' : /\.json$/i.test(file) ? 'json' : 'md'
      const abs = path.resolve(app.root, file)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, exportChat(app.chat, format, app.inUse() ? `${app.inUse().provider} · ${app.inUse().model}` : ''))
      return ui.print(`${c.green('saved')} ${path.relative(app.root, abs) || abs}`)
    }
    case 'diff': {
      // each file from before HeartCode first changed it in this session, to now
      const first = new Map()
      for (const t of app.chat.turns) for (const [rel, before] of Object.entries(t.files)) if (!first.has(rel)) first.set(rel, before)
      const want = args.join(' ').trim()
      const files = [...first.keys()].filter((f) => !want || f.includes(want)).sort()
      if (!files.length) return ui.print(want ? `No changes to ${want} in this session.` : 'No changes in this session yet.')
      let shown = 0
      const out = []
      for (const rel of files) {
        const abs = path.join(app.root, rel)
        const now = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null
        const was = first.get(rel)
        if (was === now) continue
        shown++
        if (was === null || now === null) out.push(`${c.bold(rel)} ${was === null ? c.green('(new)') : c.red('(deleted)')}`)
        if (now !== null) out.push(renderDiff(diffLines(was ?? '', now), rel, undefined, 3, 400))
      }
      out.push(c.dim(shown ? `${shown} file${shown > 1 ? 's' : ''} changed in this session${files.length > shown ? ` (${files.length - shown} back as they were)` : ''}` : 'every file HeartCode changed is back as it was'))
      return ui.showText(want ? `Changes to ${want}` : 'Changes in this session', out.join('\n'))
    }
    case 'init': {
      const has = (f) => fs.existsSync(path.join(app.root, f))
      const file = has('HEARTCODE.md') ? 'HEARTCODE.md' : 'AGENTS.md'
      const others = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.cursorrules'].filter((f) => f !== file && has(f))
      return runTask(app, prompt('agent/init', { file, existing: has(file), others: others.join(', ') }), { signal: app.signal })
    }
    case 'copy': {
      const answer = app.chat.history.at(-1)?.answer?.trim()
      if (!answer) return ui.print('No answer to copy yet.')
      const how = copyText(answer)
      return ui.print(c.dim(`copied the last answer (${answer.split('\n').length} lines)${how === 'osc' ? ' if the terminal allows it' : ''}`))
    }
    case 'background': {
      const jobs = listJobs(app.root)
      const label = (j) => `#${j.id} ${clip(j.command, 70)}`
      if (args[0] === 'off' || args[0] === 'hide') return app.toggleJobs(false)
      if (args[0] === 'stop') {
        const j = args[1] ? getJob(args[1]) : null
        const running = jobs.filter((x) => !x.exited)
        if (!j && !running.length) return ui.print(c.dim('Nothing is running in the background.'))
        const pick = j ? { j } : await ui.pick('Stop which one?', running.map((x) => ({ label: label(x), desc: `running · ${ranFor(x)}`, j: x })))
        if (!pick?.j) return
        return ui.print(stopJob(pick.j) ? `${c.ok('✓')} stopped ${label(pick.j)}` : c.dim(`#${pick.j.id} had already exited`))
      }
      if (args[0] === 'files') return jobs.length ? ui.showText('Background logs', jobs.map((j) => `${label(j)}\n  ${c.faint(j.file)}`).join('\n')) : ui.print(c.dim('No background commands yet.'))
      if (getJob(args[0])) app.jobTab = getJob(args[0]).id // /background 2: its tab
      return app.toggleJobs(true) // their logs, live, a tab each
    }
    case 'context': {
      const s = app.s
      if (!s?.messages?.length) return ui.print('Nothing in the context yet: it fills with the first message.')
      const r = contextReport(s)
      const share = (n) => (r.window ? `${Math.round((n / r.window) * 100)}%` : '')
      const bar = (n) => c.brand('█'.repeat(r.window ? Math.round((n / r.window) * 40) : 0) || (n ? '▏' : ''))
      const row = (name, n, note = '') => `  ${name.padEnd(20)} ${kTokens(n).padStart(6)} ${c.faint(share(n).padStart(4))}  ${bar(n)}${note ? ` ${c.faint(note)}` : ''}`
      const free = Math.max(0, r.compactAt - r.total)
      ui.showText(
        'Context',
        [
          `${c.muted(`~${kTokens(r.total)} of ${kTokens(r.window)} (${share(r.total)}) · ${s.client.model}`)}${r.counted ? c.faint(` · the last request, ${s.client.serverCount ? 'as the server counted it' : 'estimated (the server sent no count)'}: ${kTokens(r.counted)}`) : ''}`,
          ...r.parts.filter((p) => p.tokens).map((p) => row(p.name, p.tokens, p.note)),
          `  ${'room left'.padEnd(20)} ${kTokens(free).padStart(6)} ${c.faint(share(free).padStart(4))}  ${c.faint(`before it summarizes, at 85% (${kTokens(r.compactAt)}) — or moves to a model with more room`)}`,
          '',
          c.bold('System prompt') + c.faint(`  ${kTokens(r.system.reduce((a, x) => a + x.tokens, 0))}`),
          ...r.system.map((x) => row(x.name, x.tokens)),
          '',
          c.bold(`Tools (${r.tools.length})`) + c.faint(`  ${kTokens(r.tools.reduce((a, x) => a + x.tokens, 0))}`),
          ...r.tools.slice(0, 8).map((x) => row(x.name, x.tokens)),
          ...(r.tools.length > 8 ? [c.faint(`  ${r.tools.length - 8} more: ${kTokens(r.tools.slice(8).reduce((a, x) => a + x.tokens, 0))}`)] : []),
          '',
          c.bold('Biggest pieces'),
          ...r.biggest.map((b) => `  ${kTokens(b.tokens).padStart(6)}  ${b.what} ${c.faint(b.ago ? `· ${b.ago} message${b.ago > 1 ? 's' : ''} ago` : '· the newest')}`),
          c.faint('  /compact summarizes it (add what to keep); older tool results become pointers to their files on their own'),
        ].join('\n'),
      )
      return
    }
    case 'permissions': {
      // the level (a preset of the switches), or the switches one by one
      const levels = PERMISSIONS.filter(([p]) => p !== 'plan').map(([p, d]) => ({ label: p === 'all' ? 'Everything' : p === 'commands' ? 'Edits only' : 'Ask first', desc: d, level: p, current: ui.permission === p }))
      const top = await ui.pick('Permissions', [...levels, { label: 'Switches…', desc: 'ask or allow each kind of action on its own', switches: true }])
      if (!top) return
      if (top.level) {
        ui.setPermission(top.level)
        ui.overrides = {} // a level is the preset: its switches as they come
        delete cfg.permissionSwitches
        saveConfig(cfg)
        fs.rmSync(switchesFile(app.root), { force: true })
        return ui.print(`${c.ok('✓')} ${top.level}: ${c.faint('all switches as the level has them')}`)
      }
      const now = effective(ui.permission === 'plan' ? (ui.beforePlan ?? 'ask') : ui.permission, ui.overrides)
      const items = SWITCHES.map(([k, d]) => ({ label: d, desc: 'ticked: ask first; not ticked: just do it', key: k, checked: now[k] !== 'allow' }))
      const got = await ui.pick('Ask before…  (Space ticks, Enter saves)', items, { multi: true })
      if (!got) return
      const ticked = new Set(got.map((x) => x.key))
      const next = {}
      for (const [k] of SWITCHES) next[k] = ticked.has(k) ? 'ask' : 'allow'
      const where = await ui.pick('Keep it…', [{ label: 'In this project', where: 'project' }, { label: 'Everywhere', where: 'global' }, { label: 'This session only', where: 'session' }])
      if (!where) return
      const base = effective(ui.permission === 'plan' ? (ui.beforePlan ?? 'ask') : ui.permission, {})
      const changes = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== base[k])) // only what differs from the level
      if (where.where === 'project') {
        writeJson(switchesFile(app.root), { switches: changes })
        outOfGit(path.dirname(switchesFile(app.root)), 'permissions.json') // your choice, not the project's
      } else if (where.where === 'global') {
        if (Object.keys(changes).length) cfg.permissionSwitches = changes
        else delete cfg.permissionSwitches
        saveConfig(cfg)
        fs.rmSync(switchesFile(app.root), { force: true })
      }
      ui.overrides = where.where === 'session' ? changes : switchesFor(cfg, app.root)
      return ui.print(`${c.ok('✓')} ${SWITCHES.map(([k]) => `${k} ${next[k] === 'allow' ? 'allowed' : next[k] === 'no' ? 'never' : 'asks'}`).join(' · ')} ${c.faint(`(${where.where === 'session' ? 'this session' : where.where === 'project' ? 'this project' : 'everywhere'})`)}`)
    }
    case 'cost': {
      const u = app.chat.usage
      if (!u?.requests) return ui.print('Nothing used yet in this session.')
      const price = app.s?.client.price?.()
      return ui.showText(
        'Cost',
        `${c.bold('tokens')}  ${kTokens(u.input)} in${u.cached ? ` (${kTokens(u.cached)} from the cache)` : ''} · ${kTokens(u.output)} out · ${u.requests} request${u.requests > 1 ? 's' : ''}\n` +
          (u.priced
            ? `${c.bold('cost')}    ${money(u.cost)}${price ? c.faint(`  (${app.inUse()?.model}: $${price.input ?? 0} in / $${price.output ?? 0} out per million tokens, from models.dev)`) : ''}`
            : c.faint(`cost: not known for ${app.inUse()?.model ?? 'this model'} (models.dev doesn't list it; local and subscription models have none)`)),
      )
    }
    case 'clear_chat': // a new session; the old one stays in /resume
      ui.clear()
      app.setChat(newChat(app.root))
      if (app.s) Object.assign(app.s.client, { lastTokens: 0, speed: { tokens: 0, ms: 0 } }) // the status bar starts over too
      return
    case 'resume':
      return app.resume()
    case 'rewind':
      return app.rewind()
    case 'tree':
      return app.tree()
    case 'tidy_memory': {
      const s = await app.session()
      if (!s) return
      return s.tidyMemory(app.signal)
    }
    case 'doctor': {
      const caps = capabilities(cfg)
      const rows = caps.map((cp) => {
        const head = `  ${cp.ok ? c.green('✓') : c.red('✗')} ${c.bold(cp.name)}${cp.ok ? c.dim(' · ready') : c.yellow(' · needs setup')}`
        return cp.ok ? head : `${head}\n    ${c.faint(`install ${cp.need}`)}`
      })
      return ui.showText('External tools HeartCode features use', rows.join('\n'))
    }
    case 'mcp': {
      const all = loadServers(app.root, { includeDisabled: true }) // enabled and off, so off ones are visible
      const names = Object.keys(all)
      if (!names.length) return ui.print('No MCP servers. Add one in /settings → MCP servers, or /import from another CLI.')
      const running = new Set(app.mcp.names)
      const label = { local: c.dim('local · no sign-in'), in: c.green('signed in'), out: c.yellow('sign-in needed') }
      const rows = names.map((n) => {
        const cfg = all[n]
        const on = running.has(n)
        const where = cfg.url ?? [cfg.command, ...(cfg.args ?? [])].filter(Boolean).join(' ')
        const head = on ? `${c.brand('●')} ${c.bold(n.padEnd(16))} ${label[mcpAuth(cfg)]}` : `${c.dim('○')} ${c.dim(n.padEnd(16))} ${c.dim('off')}`
        return `  ${head}\n    ${c.faint(clip(where, 90))}`
      })
      const needs = names.some((n) => running.has(n) && mcpAuth(all[n]) === 'out')
      const off = names.some((n) => !running.has(n))
      return ui.showText('MCP servers', `${rows.join('\n')}${needs ? `\n  ${c.dim('sign in to a remote one with /login_mcp <name>')}` : ''}${off ? `\n  ${c.dim('turn one on in /settings → MCP servers')}` : ''}`)
    }
    case 'login_mcp': {
      const remote = app.mcp.names.filter((n) => app.mcp.get(n).url)
      const name = args[0] ?? (await ui.pick('Sign in to which server?', remote.map((n) => ({ label: n, desc: app.mcp.get(n).url, hint: mcpAuth(app.mcp.get(n).cfg) === 'in' ? 'signed in' : 'not signed in' }))))?.label
      if (!name) return remote.length ? undefined : ui.print('No remote MCP servers (ones with a "url") to sign in to.')
      if (!app.mcp.get(name)?.url) return ui.print(`No remote MCP server "${name}".`)
      spin(`connecting to ${name}`)
      try {
        const msg = await signInMcp(app, name, app.signal)
        unspin()
        return ui.print(`${c.green('✓')} ${msg}`)
      } catch (e) {
        unspin()
        return ui.print(`${c.red('✗')} ${e.message}`)
      }
    }
    case 'import': {
      const items = findImports(app.root)
      if (!items.length) return ui.print('Nothing to import: no commands, skills, MCP servers, instructions or memory from Claude Code, Codex, Gemini CLI, OpenCode or Cursor found.')
      for (const it of items) if (it.dup?.()) it.desc = `${c.yellow('already have it')} · ${it.desc}`
      const chosen = await ui.pick(`Import from other CLIs (${items.length} found)`, items, { multi: true })
      if (!chosen) return
      for (const it of chosen) {
        try {
          // a duplicate (also of one just imported): added only if you say so, under a free name
          const dup = it.dup?.()
          if (dup && (await ui.pick(`${it.label}: ${dup}. Add it anyway?`, [{ label: 'No, skip it', value: false }, { label: 'Yes, add it under a new name', value: true }]))?.value !== true) {
            ui.print(`${c.dim('–')} ${it.label} ${c.dim(`skipped: ${dup}`)}`)
            continue
          }
          ui.print(`${c.green('✓')} ${it.run()}`)
        } catch (e) {
          ui.print(`${c.red('✗')} ${it.label}: ${e.message}`)
        }
      }
      app.reload('skill')
      app.reload('mcp', working) // working: the old servers stop once the task is done
      log('import', chosen.map((it) => `${it.group}: ${it.label}`))
      return
    }
    case 'install_skill': {
      const url = args.find((a) => !a.startsWith('--'))
      if (!url) return ui.print('Usage: /install_skill <github repo or a SKILL.md url> [--project]')
      const scope = args.includes('--project') ? 'project' : 'global'
      spin(`installing from ${url}`)
      try {
        const msg = await installSkill(app.root, url, scope, { signal: app.signal })
        unspin()
        app.reload('skill')
        return ui.print(`${c.green('✓')} ${msg}${scope === 'project' ? ' (this folder)' : ''} ${c.dim('· run with /skill:<name>, /help lists them')}`)
      } catch (e) {
        unspin()
        return ui.print(`${c.red('✗')} could not install: ${e.message}`)
      }
    }
    case 'council':
      return app.council(line.trim().replace(/^\/council\b/, '').trim())
    case 'btw':
      return app.btw(line.trim().replace(/^\/btw\b/, '').trim(), working)
    case 'voice': {
      if (working) return ui.dictateIn() // as Space does while it works: sent when you press Enter
      const text = await ui.dictate()
      if (text) ui.ahead.push(text) // sent: the next prompt takes it, as if typed
      return
    }
    case 'todos':
      return ui.showPlan()
    case 'notifications':
      return askAlerts(app)
    case 'workers':
      return app.pickModel(args, working, 'workers')
    case 'jobs':
      return app.showJobs()
    case 'mode':
      return !args.length && ui.full ? app.selectModels('mode', working) : app.setMode(args[0], working)
    case 'effort': {
      const v = await choose(ui, 'effort', args[0], 'Thinking effort', app.cfg.effort ?? 'default')
      if (!v) return ui.print(c.dim('cancelled'))
      const said = app.applySetting('effort', v)
      if (!app.s?.strat.thinking) return ui.print(c.dim(`${said} (${app.s?.client.model ?? 'this model'} doesn't think: it applies to the ones that do)`))
      return ui.print(c.dim(said))
    }
  }
  if (!['model_info', 'compact'].includes(cmd)) {
    app.skills = loadSkills(app.root) // edits to skill files apply right away
    if (app.s) app.s.skills = app.skills
    if (cmd.startsWith('skill:')) {
      const name = cmd.slice(6)
      const k = app.skills.get(name)
      if (k && (k.use === 'me' || k.use === 'both')) return runTask(app, await app.expandSkill(k, args.join(' ')), { signal: app.signal })
      return ui.print(`unknown skill /skill:${name} ${c.dim('· /help lists the skills')}`)
    }
    if (app.skills.has(cmd)) return ui.print(`${c.dim(`/${cmd} is a skill — run it as`)} ${c.cyan(`/skill:${cmd}`)}`) // bare skill name: point to the namespaced form
    return ui.print(`unknown command /${cmd} ${c.dim('· /help lists them')}`)
  }
  const s = await app.session()
  if (!s) return
  switch (cmd) {
    case 'compact': {
      const done = await s.compact({ signal: app.signal, focus: args.join(' ') })
      if (!done) return ui.print('Nothing to compact yet.')
      s.client.lastTokens = 0
      return app.save()
    }
    case 'model_info':
      return ui.showText(s.client.model, describe(s.profile, s.strat))
  }
}

// true: done; false: stopped or failed; null: no model to run it
// a task finished, failed or waits for you: Telegram and this computer, each if set up
const notify = (cfg, event, text) => (telegram(cfg, event, text), alert(cfg, event, text))

// Notifications on this computer (alert.js): asked once at the first start in the terminal, and
// any time with /notifications. Saved whatever the answer (Esc: off), so the first start's question
// isn't asked again; how to change it is said each time.
let alertsAsked = false
async function askAlerts(app, first = false) {
  const { ui, cfg } = app
  const a = cfg.alerts ?? {}
  const now = a.sound && a.popup ? 'both' : a.sound ? 'sound' : a.popup ? 'popup' : 'off'
  const items = [
    { label: 'A sound and a desktop notification', key: 'both', sound: true, popup: true },
    { label: 'Only a sound', desc: "HeartCode's own: a heartbeat", key: 'sound', sound: true, popup: false },
    { label: 'Only a desktop notification', key: 'popup', sound: false, popup: true },
    { label: first ? 'No, thanks' : 'Off', key: 'off', sound: false, popup: false },
  ].map((it) => (!first && it.key === now ? { ...it, label: `${it.label} ${c.faint('(now)')}` } : it))
  const it = await ui.pick(first ? 'Let HeartCode tell you when a task finishes, fails or waits for you?' : 'Notifications on this computer', items, { quiet: true }) // not a message: nothing left in the conversation
  const pick = it ?? (first ? items.at(-1) : null)
  if (!pick) return
  cfg.alerts = { ...a, sound: pick.sound, popup: pick.popup }
  saveConfig(cfg)
  ui.notice(`Notifications: ${pick.key === 'off' ? 'off' : pick.key === 'both' ? 'a sound and a desktop notification' : pick.key === 'sound' ? 'a sound' : 'a desktop notification'} · change them any time: /notifications or /settings → Notifications`, 10000)
  if (pick.sound && first) playSound('done') // what it sounds like
}

// Every model failed this request (client.js e.failures): which, why in plain words, and what to do,
// by the kind of failure most of them had. null: not that kind of error.
function failedModels(e) {
  const all = [...(e.failures ?? [])]
  if (!all.length) return null
  const kinds = all.map(([, f]) => (!f.status ? 'reach' : [401, 403].includes(f.status) ? 'key' : f.status === 429 ? 'rate' : f.status === 404 ? 'gone' : 'other'))
  const most = ['key', 'rate', 'reach', 'gone', 'other'].find((k) => kinds.filter((x) => x === k).length > all.length / 2) ?? 'other'
  const hint = {
    key: 'Check the API keys on /settings (Providers).',
    rate: "They're rate-limited: wait a little, or add another provider on /settings.",
    reach: 'Check your internet connection, or whether the provider is up (Test on /settings).',
    gone: 'These models are gone from their providers: choose others on /settings or with /select_model.',
    other: 'See each provider on /settings (Test shows what it says).',
  }[most]
  const head = all.length === 1 ? `✗ ${all[0][0].split('/').slice(1).join('/')} couldn't answer` : `✗ None of the ${all.length} models tried could answer`
  return { head, lines: all.map(([who, f]) => `${who} · ${failReason(f)}`), hint }
}

async function runTask(app, task, ctl) {
  const { ui } = app
  try {
    const s = await app.session()
    if (!s) return null
    let answer
    try {
      answer = await s.run(task, ctl?.signal)
    } finally {
      app.save()
    }
    // how it ended, by the answer's Result block: ❓ ⛔ waits for you, ❌ failed; else done
    const block = s.saidDone
    const head = block?.waiting ? `⏳ Waiting for you · ${path.basename(app.root)}` : block?.failed ? `❌ Failed · ${path.basename(app.root)}` : `✅ Done · ${path.basename(app.root)} · ${duration(ui.worked())}`
    notify(app.cfg, block?.waiting ? 'waiting' : block?.failed ? 'failed' : 'done', `${head}\n${clip(task.split('\n')[0], 200)}\n\n${clip(String(answer ?? '').trim(), 3500)}`)
  } catch (e) {
    ui.stopSpin()
    log('error', e.name === 'AbortError' || ctl?.signal.aborted ? 'task interrupted by the user' : e.stack)
    if (e.name === 'AbortError' || ctl?.signal.aborted) ui.print(c.muted('\n⏹ stopped'))
    else {
      const said = failedModels(e)
      ui.print(said ? `\n${c.red(said.head)}\n${said.lines.map((l) => c.faint(`  ${l}`)).join('\n')}\n${c.muted(said.hint)}` : c.red(`\nerror: ${errorText(e)}`))
      notify(app.cfg, 'failed', `❌ Failed · ${path.basename(app.root)}\n${clip(task.split('\n')[0], 200)}\n\n${clip(said ? [said.head, ...said.lines, said.hint].join('\n') : e.message, 1500)}`)
    }
    return false
  }
  return true
}

// A newer HeartCode: asked of npm in the background at the start and every hour after (one left open for days still
// hears of it), said once per version and kept in the status bar; and one installed while this one runs (npm install -g
// in another window: it still runs the old code), looked for every minute. Once for the whole of HeartCode, whatever
// the number of tabs: each tab asked npm and read package.json for itself before. A tab opened later is told what's known.
const updates = { started: false, update: null, installed: null }
function watchUpdates(app, cfg) {
  if (updates.update) app.update = updates.update
  if (updates.installed) app.installed = updates.installed
  if (updates.started) return
  updates.started = true
  const apps = () => (tabsRef ? tabsRef.list.map((t) => t.app).filter(Boolean) : [app])
  const say = (text, ms) => {
    ;(screenNow() ?? app.ui).notice(text, ms)
    for (const a of apps()) a.ui.render?.()
  }
  const askNpm = () =>
    checkUpdate()
      .then((u) => {
        if (!u?.newer || updates.update?.latest === u.latest) return
        updates.update = u
        for (const a of apps()) a.update = u
        say(`HeartCode ${u.latest} is out (this is ${u.current}) · /update`, 10000) // and in the status bar
      })
      .catch(() => {})
  if (cfg.updateCheck !== false) askNpm(), setInterval(askNpm, 3600_000).unref()
  setInterval(() => {
    const v = installedVersion()
    if (!v || !newer(v, VERSION) || updates.installed === v) return
    updates.installed = v
    for (const a of apps()) a.installed = v
    say(`HeartCode ${v} is installed, but this one still runs ${VERSION} · /update restarts into it`, 30000)
  }, 60_000).unref()
}

async function repl(app, f = {}) {
  const { ui, cfg } = app
  ui.fullscreen({ mouse: cfg.mouse !== false }) // HeartCode's wheel and selection ("mouse": false: the terminal's own: then its wheel scrolls the whole screen)
  let ctl = null
  // stopped by you (Esc, Ctrl+C; not Alt+S/Alt+A, which stop to send it): the queue isn't sent, it's
  // back in the input (with what's typed there), to edit or drop (back: the screen took it out of the queue)
  const stop = (back = null) => {
    if (back) app.nextInput = back
    if (!ctl) return
    ui.notice('') // "Press Esc again to stop" is done with
    ctl.abort()
  }
  loadPrices().then(() => ui.render?.()) // models.dev: what each model can do, for the model lists
  refreshInBackground() // the rankings, each a day old at most (what's kept is used meanwhile)
  // Ctrl+C: stops what's running; clears the input if there's text; otherwise asks before quitting
  // (a second Ctrl+C within 2s quits, also when something is stuck).
  let lastInterrupt = 0
  // Ctrl+C twice: all of HeartCode (its tabs come back next time, in continueTabs)
  const quit = () => {
    if (app.tabs) app.tabs.quitting = true
    ui.print()
    ui.close()
    exit(0)
  }
  // Restart into the HeartCode installed now (after /update): this run's tabs open again in the new
  // one (continueTabs, not asked) and it gets the terminal (the main thread hands it over, host.js);
  // this process only waits for it to end and ends with it. ponytail: each restart leaves one waiting
  // process (a few MB) until HeartCode quits
  app.restart = async () => {
    const apps = app.tabs?.list.map((t) => t.app).filter(Boolean) ?? [app]
    const busy = apps.filter((a) => a !== app && a.ui.busySince && a.ui.busyTask).length
    if (busy) {
      const go = await ui.pick(`Restart HeartCode? ${busy === 1 ? 'Another tab is' : `${busy} tabs are`} still working: that stops.`, [
        { label: 'Yes, restart', desc: 'every tab opens again where it was', yes: true },
        { label: 'No', desc: '/update restarts it later' },
      ])
      if (!go?.yes) return false
    }
    if (app.tabs) saveTabs(app.tabs)
    for (const a of apps) a.mcp?.dispose?.(), a.ui.stopSpin()
    const drop = new Set(['--continue', '-c', '--resume', '-r'])
    const args = process.argv.slice(1).filter((a, i, all) => !drop.has(a) && !/^--(resume|session)-id(=|$)/.test(a) && !/^--(resume|session)-id$/.test(all[i - 1] ?? '')) // the tabs come back instead
    restartInto([fileURLToPath(new URL('../bin/heartcode.js', import.meta.url)), ...args.slice(1)])
    return new Promise(() => {}) // and this tab waits here for good
  }
  // Alt+W, /close_tab: this tab, after asking (working: that stops too); the last one quits
  let closing = false
  app.closeTab = async (working = false) => {
    if (closing) return
    closing = true
    try {
      const last = (app.tabs?.list.length ?? 1) < 2
      const go = await ui.pick(`Close this tab?${working ? ' It is still working: that stops too.' : ''}`, [
        { label: 'Yes, close it', desc: last ? 'the last tab: HeartCode quits (it comes back next time)' : undefined, yes: true },
        { label: 'No' },
      ])
      if (!go?.yes) return
      if (last && app.tabs) app.tabs.quitting = true
      ctl?.abort()
      ui.cancelAsk()
      app.mcp?.dispose?.() // its servers stop now, and their exit hook goes
      if (!app.tabs?.list.some((t) => t.app && t.app !== app && t.app.root === app.root)) stopServers(app.root) // the last tab on this project: its language servers too
      ui.close()
    } finally {
      closing = false
    }
  }
  const others = () => (app.tabs?.list.length ?? 1) - 1
  // working: like Esc, a second Ctrl+C within 2.5s stops it (a stray one doesn't); one more quits
  let stopArm = 0
  // What the screen (main thread) tells the engine: a key's meaning, a command typed while it works, a preference changed
  Object.assign(ui.onMessage, {
    escape: (back) => stop(back),
    panel: () => app.toggleJobs(), // Alt+B: the background commands' logs, side by side, live
    jobs: () => app.showJobs(), // Alt+O: the orchestrator's jobs
    closeTab: (working) => !closing && app.closeTab(working),
    waiting: (question) => notify(cfg, 'waiting', `⏳ Waiting for an answer · ${path.basename(app.root)}\n${clip(question.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s*›\s*$/, '').replace(/^\?\s*/, '').trim(), 1000)}`), // a question or a permission while it works (Telegram)
    ahead: (texts) => void texts, // (the screen keeps the queue itself)
    // a command typed while it works: run now, beside the task (it leaves the conversation alone: RIGHT_AWAY, checked there)
    now: (line) =>
      ownAsk
        .run(true, () => slash(app, line, true)) // its questions and lines are yours, not the task's (ui.js ownAsk)
        .then((r) => r === 'exit' && (ctl?.abort(), app.save(), quit()))
        .catch((e) => (log('error', e.stack), ui.print(c.red(`error: ${e.message}`)))),
    interrupt: (hasLine) => {
      const again = Date.now() - lastInterrupt < 2000
      lastInterrupt = Date.now()
      if (ctl) {
        if (again && !stopArm) return quit() // already stopping (or stuck): quits
        if (Date.now() - stopArm >= 2500) return (stopArm = Date.now()), (lastInterrupt = 0), ui.notice('Press Ctrl+C again to stop', 2500)
        stopArm = 0
        stop()
        ui.cancelAsk()
        return ui.warn(`stopping… (Ctrl+C again to quit${others() ? ` HeartCode, all ${others() + 1} tabs` : ''})`)
      }
      stopArm = 0
      if (hasLine) {
        lastInterrupt = 0 // clearing isn't the first half of quitting
        return ui.clearInput()
      }
      if (again) return quit() // the second within 2s (also when the first stopped the work)
      ui.notice(others() ? `Press Ctrl+C again to quit HeartCode (all ${others() + 1} tabs; Alt+W closes just this one)` : 'Press Ctrl+C again to quit', 2000)
    },
  })
  // the header (pinned to the top of the full screen, drawn there) said once on a plain terminal
  const home = process.env.HOME
  const where = home && app.root.startsWith(home) ? '~' + app.root.slice(home.length) : app.root
  if (!ui.full) ui.print(`${c.brand('♥')} ${c.bright(c.bold('HeartCode'))} ${c.faint(VERSION)}  ${c.muted(where)}${app.chat?.num ? c.faint(`  · session #${app.chat.num}`) : ''}`)
  // nothing set up yet: how to, at once (not only after a first message); a local server is looked for first
  if (!Object.keys(cfg.providers).length) app.detectLocal().then((found) => (found ? ui.render?.() : ui.print(HOWTO)))
  else if (!cfg.providers[cfg.provider] || !cfg.model) ui.print(NO_MODELS)
  if (f.onStart) await f.onStart(app)
  if (f.continue) {
    const last = listChats(app.root)[0]
    if (last) await app.resume(last)
    else ui.notice('No earlier session in this folder to continue', 6000)
  }
  if (f['resume-id']) await app.resume(chatInfo(f['resume-id'], app.root))
  else if (f.resume) await app.resume()
  if (f.model) useModel(app, f.model) // a continued tab's own model
  // models this folder picked earlier (/select_model): said, with the way back to your whole list
  if (app.orchestrating() && cfg.orchestrators?.length) ui.notice(`This folder's orchestrator: ${cfg.orchestrators.map((t) => t.model).join(', ')} (picked earlier) · /select_model auto for the best of yours`, 10000)
  else if (!app.orchestrating() && app.folderModels && cfg.session?.length) ui.notice(`This folder uses ${cfg.session.map((t) => t.model).join(', ')} (picked earlier) · /select_model auto for the whole list again`, 10000) // not a message
  app.tabs?.onChange?.() // the conversation it opened with
  watchUpdates(app, cfg) // a newer HeartCode (npm, and what's installed here): looked for once, for every tab
  if (!ui.noUser) startCleaning((text) => ui.notice(text, 15000)) // HeartCode's own snapshots and saved outputs kept small: a pass now and every few hours, in a worker
  if (!ui.noUser) tidyOnce((text) => (screenNow() ?? ui).notice(text, 15000)) // what older versions left behind: once after an update, in a worker; said once when it was worth a line
  // this folder's own setup (a cloned repo's hooks and MCP servers run commands): used once you say so
  if (!trusted(app.root) && ui.permission === 'all') trust(app.root), reloadPrompts() // runs everything: used without asking
  else if (!trusted(app.root)) {
    const files = setupFiles(app.root)
    const yes = await ui.pick(`This folder has its own HeartCode setup (${files.join(', ')}). Its hooks and MCP servers run commands on this computer. Use it?`, [
      { label: 'Yes, use it', desc: 'for these files as they are now; asked again if they change', use: true },
      { label: 'No', desc: 'HeartCode works here without them' },
    ], { quiet: true })
    if (yes?.use) trust(app.root), reloadPrompts()
    else ui.notice(`This folder's own setup isn't used (${files.join(', ')}); you're asked again next time`, 8000)
  }
  for (;;) {
    // the first start: whether to be told when a task finishes (once, in one tab); once there's a model
    // to work with (not over the "set up a model" screen)
    if (cfg.alerts === undefined && !alertsAsked && cfg.providers[cfg.provider] && cfg.model) {
      alertsAsked = true
      await askAlerts(app, true)
    }
    const line = await ui.ask(` ${c.magenta('♥')} `, { suggest: true, initial: app.nextInput, history: true })
    app.nextInput = undefined
    if (line === null) break
    const t = line.trim()
    if (!t) continue
    ctl = new AbortController()
    app.signal = ctl.signal // Esc stops whatever this line started (a task, a probe, …)
    ui.escArm = 0 // a fresh task: a first Esc from before doesn't count toward stopping this one
    const command = app.isCommand(t)
    ui.busy(command ? 400 : 0, { task: !command }) // the spinner stays until this line's work is done (a command: if it takes a while)
    if (command) {
      const mark = ui.mark?.() // what it prints goes back out of the conversation when it's done
      ui.inCommand = true // its own questions aren't echoed (one line said: above the input, not a box)
      try {
        if ((await slash(app, t)) === 'exit') {
          if (app.tabs) app.tabs.quitting = true
          break
        }
      } catch (e) {
        ui.stopSpin()
        log('error', e.stack)
        ui.print(c.red(`error: ${errorText(e)}`))
      }
      ui.inCommand = false
      if (mark) ui.unmark(mark, /^\S+/.exec(t)[0])
    } else {
      ui.osc?.(`\x1b]0;● ${path.basename(app.root)} · HeartCode\x07`)
      let ok = await runTask(app, ui.unpaste(t), ctl) // a paste goes to the model whole
      // plan mode: the plan is done; go ahead with it?
      while (ok && ui.permission === 'plan' && !ctl.signal.aborted) {
        const back = ui.beforePlan && ui.beforePlan !== 'plan' ? ui.beforePlan : 'all'
        const go = await ui.pick('Go ahead with this plan?', [
          { label: 'Yes', desc: Object.fromEntries(PERMISSIONS)[back], mode: back },
          ...(back !== 'ask' ? [{ label: 'Yes, and ask before every change', mode: 'ask' }] : []),
          { label: 'No, keep planning', desc: 'then type what to change in the plan' },
        ])
        if (!go?.mode) break
        ui.setPermission(go.mode)
        ok = await runTask(app, prompt('agent/plan-approved'), ctl)
      }
      if (ui.busySince && ok !== null) ui.print(c.faint(c.italic(`✻ took ${duration(ui.worked())}`))) // fixed once the reply is in (not when no model ran)
      // done, said by the terminal too: its title (the desktop notification and sound: notify, as chosen)
      ui.osc?.(`\x1b]0;${ok === null ? '♥' : '✓'} ${path.basename(app.root)} · HeartCode\x07` + (ok !== null && !ctl.signal.aborted && ui.worked() > 10_000 && overSsh && cfg.alerts?.popup ? '\x1b]9;HeartCode: done\x07' : '')) // the terminal's own popup only over SSH (this computer's can't reach you there), and only when you chose notifications
    }
    ui.idle()
    ctl = null
    app.afterLine()
    app.tabs?.onChange?.() // the conversation may be another now (/resume, /fork, /clear_chat)
    if (ui.tail && !command) ui.print() // nothing after /clear_chat, nor after a command (it left nothing)
  }
  ui.close()
}

export async function main() {
  // "heartcode page <file|url>": a web page checked in a browser (src/check.js). Only that: a prompt
  // that starts with "page" ("page fix the footer") is a prompt
  const target = process.argv[3]
  if (process.argv[2] === 'page' && process.argv.length === 4 && (/^https?:\/\//.test(target) || fs.existsSync(target))) return exit((process.exitCode = await (await import('./check.js')).pageCommand(target)))
  if (process.argv[2] === 'page' && process.argv.length === 4 && /[./\\]/.test(target)) return console.error(`heart page: no such file: ${target}`), exit((process.exitCode = 1)) // a file meant, not there: not taken as a task
  // the command line as the main thread read it too (commands.js: --ask <list>, -w, "--resume <id>")
  const { f, positionals } = parseCli(process.argv.slice(2), (id) => Boolean(chatInfo(id)))
  let runSwitches = {} // --allow edit,web --ask shell: for this run
  try {
    runSwitches = fromLists(f.allow, f['ask-for'])
  } catch (e) {
    throw new Error(`--allow/--ask: ${e.message}`)
  }
  if (f.help) return console.log(HELP)
  if (f.version) return console.log(VERSION)
  if (f.context && !(Number(f.context) > 0)) throw new Error('--context must be a number of tokens')
  for (const k of ['output-format', 'input-format']) if (f[k] && !['text', 'json', 'stream-json'].includes(f[k])) throw new Error(`--${k} must be text, json or stream-json`)
  if (f['permission-mode'] && !PERMISSION_MODES[f['permission-mode']]) throw new Error(`--permission-mode must be one of ${Object.keys(PERMISSION_MODES).join(', ')}`)

  if (f.effort && !['default', 'low', 'medium', 'high'].includes(f.effort)) throw new Error('--effort must be low, medium, high or default')
  const cfg = loadConfig({ baseUrl: f['base-url'], model: f.provider && f.model ? `${f.provider} ${f.model}` : f.model, apiKey: f['api-key'], context: f.context })
  setTheme(cfg.theme)
  themeIs(cfg.theme) // the screen's palette too (main thread)
  if (f.logs !== undefined) forceLogs(f.logs)
  useLogs(cfg)
  useRecords(cfg)
  const safe = { ...cfg, providers: Object.fromEntries(Object.entries(cfg.providers).map(([n, p]) => [n, { ...p, apiKey: p.apiKey && mask(p.apiKey) }])) }
  log('start', `heartcode ${VERSION} · node ${process.version} · ${process.platform} · cwd ${process.cwd()} · engine in a ${inWorker ? 'worker thread' : 'the main thread'}`, { args: process.argv.slice(2).map((a) => (a === f['api-key'] ? mask(a) : a)), config: safe })
  // --provider: one model alone, as -m does: with -m, that one (above); alone, that provider's first
  // model in your list
  if (f.provider) {
    if (!cfg.providers[f.provider]) throw new Error(`no provider "${f.provider}" (heartcode providers lists them)`)
    if (!f.model) {
      const t = [{ provider: cfg.provider, model: cfg.model }, ...(cfg.rotation?.then ?? [])].find((x) => x.provider === f.provider && x.model)
      if (!t) throw new Error(`--provider ${f.provider}: no model in the list is from it; add -m <model>`)
      Object.assign(cfg, { ...t, session: [t], pinned: true })
    }
  }
  // --fallback-model: after the model given (as in Claude Code's -p), when it fails
  cfg.fallbacks = (f['fallback-model'] ?? []).map((v) => {
    const t = parseModel(v, cfg.providers, cfg.provider)
    if (isAuto(v) || !cfg.providers[t.provider]) throw new Error(`--fallback-model ${v}: give provider/model, or a model of ${cfg.provider} (heart models lists them)`)
    return t
  })
  if (f.effort) cfg.effort = f.effort === 'default' ? undefined : f.effort
  if (f['mcp-config'] || f['strict-mcp-config']) cfg.mcp = { extra: f['mcp-config'] ?? [], strict: Boolean(f['strict-mcp-config']) }
  extraSkillDirs.push(...(f['skills-dir'] ?? []).map((d) => path.resolve(d)))
  if (f.save) {
    cfg.adhoc = null
    // the model given (-m, -u): saved as #1, not just for this run
    if (cfg.session?.length) [cfg.provider, cfg.model, cfg.session, cfg.pinned] = [cfg.session[0].provider, cfg.session[0].model, undefined, undefined]
    saveConfig(cfg)
    ;(f.print ? console.error : console.log)(c.dim(`saved to ${CONFIG_FILE}`)) // -p: stdout is the answer only
  }
  const sub = ['models', 'providers', 'config', 'settings'].includes(positionals[0]) && positionals.length <= 2 ? positionals[0] : null

  if (sub === 'settings') {
    const { url, local } = await startSettings({ cfg })
    console.log(`${c.brand('♥')} HeartCode settings: ${url}\n${c.dim(`${overSsh ? 'open it in a browser' : 'opened in the browser'} · from another device on this network, open the link above · Ctrl+C to stop`)}`)
    openBrowser(local)
    return new Promise(() => {}) // until Ctrl+C
  }

  if (sub === 'config') {
    const file = readJson(CONFIG_FILE, {})
    for (const p of Object.values(file.providers ?? {})) if (p.apiKey) p.apiKey = mask(p.apiKey)
    return console.log(`${CONFIG_FILE}\n${JSON.stringify(file, null, 2)}`)
  }

  if (f.acp) {
    // each editor session gets its own App, for its folder and its MCP servers
    cfg.maxRetries ??= 10
    // each editor session its own settings (one choosing a model doesn't change the others')
    const apps = []
    const makeApp = (root, ui, mcp) => {
      const app = new App({ ...structuredClone(cfg), ...(mcp && { mcp: { extra: [mcp] } }) }, ui, root)
      if (!f.workflow) app.memory = null // an editor drives it: HeartCode's own notes are part of its workflow
      usePromptsFrom(app.root) // its .heartcode/prompts override the built-in sections (as newApp's)
      return apps[apps.push(app) - 1]
    }
    watchSettings(() => apps, cfg) // the settings page's changes, into every editor session
    trustAll.on = true // an editor: its own workspace trust decides
    tidyOnce() // (as a program's run: nothing said)
    exit(await runAcp({ makeApp, workflow: Boolean(f.workflow), version: VERSION, permission: f['permission-mode'] ? PERMISSION_MODES[f['permission-mode']] : (cfg.permissions ?? 'ask') }))
    return
  }
  const headless = f.print || f['output-format'] || f['input-format'] === 'stream-json'
  if (headless) tidyOnce() // a program's runs too (one that only ever runs -p gets no other cleanup): in a worker, beside the answer, nothing said
  if (headless) trustAll.on = true // -p: the folder's own setup is used, as it is (whoever runs it chose the folder)
  if (f['max-retries'] !== undefined || headless) cfg.maxRetries = Number(f['max-retries'] ?? 10) // nobody is there to press Esc
  if (f['max-turns']) cfg.maxTurns = Number(f['max-turns'])
  // An App on a screen (one per tab). ui: a HeadlessUI (-p), or the screen on the main thread (a RemoteUI).
  const newApp = (cfg, root, ui) => {
    ui ??= new HeadlessUI({ verbose: f.verbose })
    // Everything is allowed unless the user chose otherwise (saved), or --ask for this run.
    ui.permission = f['dangerously-skip-permissions'] ? 'all' : f['permission-mode'] ? PERMISSION_MODES[f['permission-mode']] : f.ask ? 'ask' : f.yes ? 'all' : (cfg.permissions ?? 'all')
    if (!headless) {
      ui.queueMode = cfg.queue ?? 'all'
      ui.hideThinking = cfg.showThinking === false
    }
    ui.overrides = { ...switchesFor(cfg, root), ...runSwitches }
    const app = new App(cfg, ui, root)
    usePromptsFrom(app.root) // its .heartcode/prompts override the built-in sections
    if (ui instanceof RemoteUI) {
      ui.voiceConfig = () => ({ voice: cfg.voice, providers: cfg.providers })
      ui.state = () => app.uiState() // what the screen draws from (status bar, header, plan…), pushed as it changes
      ui.quiet = () => !ui.busySince && !app.working && !ui.helpers.size && !ui.jobs.size && !app.s?.client.inFlight && !app.s?.wrapping && !runningJobs(app.root).length // nothing that changes by itself (remote-ui.js watch)
      ui.watch()
      // what the screen asks beside the keys: a preference changed (Shift+Tab, Alt+H, Alt+M), a list for its menu
      Object.assign(ui.onMessage, {
        pref: (name, value) => {
          if (name === 'permissions' && value === 'plan') return // for this session only: HeartCode doesn't start in plan mode
          cfg[name] = value
          saveConfig(cfg)
        },
        menu: (kind) => app.menu(kind).then((lists) => ui.menuLists(kind, lists), (e) => log('error', e.stack)),
      })
    }
    return app
  }
  let root = path.resolve(f.cwd ?? process.cwd())
  // a session of another folder (--resume <id> from anywhere): run in its project, where its files
  // are (what it changed is kept relative to it, and /rewind puts files back there)
  const other = (f['resume-id'] || f['session-id']) && chatInfo(f['resume-id'] || f['session-id'], root)
  if (other?.root && path.resolve(other.root) !== root) {
    if (!fs.existsSync(other.root)) throw new Error(`session ${other.id} was in ${other.root}, which is gone`)
    root = path.resolve(other.root)
  }
  const wt = f.worktree !== undefined ? createWorktree(root, f.worktree) : null
  if (wt) {
    root = wt.cwd
    log('worktree', `working in ${wt.dir} on ${wt.branch}`)
    process.on('exit', () => wt.done || activeUI?.noUser || console.error(c.dim(`worktree kept: ${wt.dir} (branch ${wt.branch})`)))
  }
  // The full screen: in tabs (the first one is this folder; /tab and Alt+T open more). The tabs and
  // their screens are the main thread's (host.js); each asks here for its App.
  if (!headless && !sub && !positionals.length && screens.kind === 'tui') {
    if (f['resume-id'] && !chatInfo(f['resume-id'], root)) throw new Error(`no session ${f['resume-id']}`)
    const saved = readJson(TABS_FILE, {})[root] // before this run's first tab replaces it
    const asked = f.continue || f.resume || f['resume-id'] || f['session-id'] // a session was chosen already
    const tabs = new RemoteTabs()
    tabs.root = root
    tabs.onChange = () => saveTabs(tabs)
    watchSettings(() => tabs.list.map((t) => t.app).filter(Boolean), cfg)
    tabsRef = tabs
    screens.use((key, o) => {
      const tab = tabs.ensure(key, o)
      const ui = new RemoteUI(key, { full: o.full })
      const app = newApp(o.first ? cfg : track({ ...cfg }, cfg), o.root ?? root, ui) // its own copy, its own changes saved (config.js track)
      Object.assign(tab, { app, ui })
      Object.assign(app, { tabs, tab, worktree: o.wt ?? (o.first ? wt : null) })
      ui.onClose = () => tabs.closing(tab) // closed while others stay open: off the list at once
      if (o.first && !o.recover) {
        if (f['no-memory']) app.memory = null
        if (f['session-id']) app.setChat(loadChat(f['session-id'], app.root) ?? { ...newChat(app.root), id: f['session-id'] })
      }
      // recover: the engine was started again after a crash: each tab goes on from its last save
      const how = o.recover ? (o.chat && chatInfo(o.chat.id, app.root) ? { 'resume-id': o.chat.id } : {}) : o.first ? { ...f, onStart: !asked && ((a) => continueTabs(a, saved)) } : o.chat ? { 'resume-id': o.chat.id, model: o.model } : {}
      logContext.run({ tab: o.n }, async () => {
        try {
          await repl(app, how)
          if (tabs.quitting) {
            // quitting: every tab's worktree is kept or removed, then out (other tabs' work stops)
            for (const t of tabs.list) if (t.app) await leaveWorktree(t.app)
            return exit(process.exitCode ?? 0)
          }
          if (tabs.list.includes(tab)) await leaveWorktree(app) // the last tab: the full screen is gone
          else leaveTabWorktree(app)
        } catch (e) {
          log('error', e.stack)
          ui.print(c.red(`error: ${errorText(e)}`))
        }
        ui.done()
      })
    })
    return // the tabs come and go as the main thread says; the engine ends when it says so
  }
  // the screen: headless has none; `heart providers` prints to this thread's stdout (the main thread passes it on); a task on a plain terminal has the main thread's screen
  const ui = headless ? null : sub ? new UI({ input: process.stdin, output: process.stdout }) : await screens.first()
  const app = newApp(cfg, root, ui)
  activeUI = app.ui
  app.worktree = wt
  if (sub === 'providers') return app.listProviders(), app.ui.close(), exit(0)
  if (sub === 'models') return await app.listModels(positionals[1] ?? '', { all: f.all, json: f.json }), app.ui.close(), exit(0)
  if (f['no-memory']) app.memory = null
  const ownSystem = f['system-prompt'] ?? (f['system-prompt-file'] && fs.readFileSync(f['system-prompt-file'], 'utf8'))
  if (headless && !f.workflow) app.memory = null // HeartCode's notes and lessons are its own workflow: off for a program driving it
  const chat = f['resume-id'] ? loadChat(f['resume-id'], app.root) : f.continue && headless ? loadChat(listChats(app.root)[0]?.id, app.root) : f['session-id'] ? (loadChat(f['session-id'], app.root) ?? { ...newChat(app.root), id: f['session-id'] }) : null
  if (f['resume-id'] && !chat) throw new Error(`no session ${f['resume-id']}`)
  if (chat && (headless || !f['resume-id'])) app.setChat(chat) // interactive: resumed below, with its transcript
  // a program's one-off run in a temp folder (a side question asked with -p from the system's temp folder): no session
  // file, nobody comes back to it. One it names (--session-id) or goes on with (--resume, --continue) is kept
  if (headless && !chat && !f['session-id'] && !f.continue && isTemp(root)) neverSaved(app.chat)
  if (headless || positionals.length) watchSettings(() => [app], cfg) // an app's run takes the settings page's changes too
  if (headless) {
    app.allowTools = [...(f.allowedTools ?? []), ...(f['allowed-tools'] ?? [])]
    app.denyTools = [...(f.disallowedTools ?? []), ...(f['disallowed-tools'] ?? [])]
    app.orchestrate = Boolean(f.orchestrate)
    const code = await runHeadless(app, { prompt: positionals.join(' '), input: f['input-format'], output: f['output-format'], appendSystem: f['append-system-prompt'], ownSystem, workflow: f.workflow, partial: f['include-partial-messages'] })
    if (wt && worktreeState(wt).empty) removeWorktree(wt) // else kept, for the caller to merge (its path is in the log)
    return exit(code) // MCP servers are stopped by the exit hooks
  }
  if (positionals.length) {
    const ok = await runTask(app, positionals.join(' '))
    app.ui.close()
    await leaveWorktree(app)
    return exit(ok ? 0 : 1) // MCP servers are stopped by the exit hooks
  }
  // the terminal isn't one for the full screen (piped): the plain prompt
  watchSettings(() => [app], cfg)
  await repl(app, f)
  await leaveWorktree(app)
  exit(process.exitCode ?? 0) // /exit or Ctrl+D: quit, even if a timer or an MCP server is still around
}

// The screens the main thread opens (host.js): each `open` message asks for an App on a RemoteUI. The
// kind of run (the full screen in tabs, one plain terminal, or the engine owning the terminal: headless,
// an editor) is the main thread's call; the first screen is waited for where one is needed.
const screens = {
  kind: workerData?.kind ?? 'own',
  opener: null, // (key, opts): set by main()
  queue: [], // opens that came before main() was ready for them
  use(fn) {
    screens.opener = fn
    for (const m of screens.queue.splice(0)) fn(m.t, m.open)
  },
  first() {
    return new Promise((resolve) => screens.use((key, o) => resolve(new RemoteUI(key, { full: false }))))
  },
}
onMain('open', (m) => (screens.opener ? screens.opener(m.t, m.open) : screens.queue.push(m)))
onMain('shutdown', (m) => exit(m.shutdown ?? 0))
watchRunning(tellRunning) // commands being waited on: a signal meanwhile is one of theirs (the main thread decides)

let activeUI = null // the screen in use (a plain terminal's); in tabs: the one on screen
let tabsRef = null
const screenNow = () => tabsRef?.at?.ui ?? activeUI
// A bug in HeartCode itself: logged and said, and HeartCode goes on (the conversation, the work, the
// screen stay); only before the screen is up does it stop.
function caught(e, what) {
  const say = ownError(e, what)
  const ui = screenNow()
  if (!say) return
  if (!ui?.full) return void console.error(say)
  try {
    ui.warn(say)
  } catch {}
}
// The end: said by the main thread, after it has put the terminal back (host.js)
function die(line) {
  screenNow()?.close()
  if (inWorker) tellFatal(line)
  else console.error(line)
  exit(1)
}
process.on('uncaughtException', (e) => {
  if (screenNow()?.full) return caught(e, 'engine error')
  log('crash', e?.stack ?? e)
  die(`${c.red('crash:')} HeartCode stopped: ${e?.message ?? e} (${crashWhere(writeCrash('engine crash', e))})`)
})
process.on('unhandledRejection', (e) => (e?.name === 'AbortError' ? log('crash', 'unhandled rejection:', e.stack) : caught(e, 'unhandled rejection')))
// At the end (the main thread, which has the terminal, has left the full screen by then).
process.on('exit', (code) => {
  log('exit', `code ${code}`)
  const logs = [LOG_FILE ?? (LOG_DIR && fs.existsSync(LOG_DIR) ? LOG_DIR : null), requestLog.dir].filter(Boolean)
  if (!logs.length) return
  process.stderr.write(c.dim(`${logs.map((l) => `${l === requestLog.dir ? 'requests' : 'log'}: ${l}`).join('\n')}\n`))
})
// main() is run by src/engine.js (the worker); a failure before the screen is up ends the run
export function failed(e) {
  log('error', e?.stack ?? e)
  die(`${c.red(isBug(e) ? 'crash:' : 'error:')} ${errorText(e)}`)
}
