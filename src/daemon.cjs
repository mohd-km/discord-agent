'use strict';

const fs = require('fs');
const path = require('path');
const { buildGeometricAvatarDataUri } = require('./avatar.cjs');
const { ProjectStore, ProjectRooms } = require('./projects.cjs');
const { ThreadStore } = require('./store.cjs');
const { runAgent } = require('./runner.cjs');
const { TaskBoard } = require('./tasks-sync.cjs');
const { createActionShortCircuit } = require('./io-gate.cjs');

const ROOT = path.resolve(__dirname, '..');
const DISCORD_API = 'https://discord.com/api/v10';
const GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';

// Load .env if present
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

function loadConfig() {
  const userPath = process.env.DISCORD_CONFIG || path.join(ROOT, 'departments.json');
  const fallback = path.join(ROOT, 'departments.example.json');
  return JSON.parse(fs.readFileSync(fs.existsSync(userPath) ? userPath : fallback, 'utf8'));
}

const FRONT_DOOR_ALIASES = new Set(['memory', 'mkm', 'orchestrator', 'general']);

/**
 * Deterministic auto-router for #memory (preserving mkm/memory/orchestrator aliases) and parallel #mention fan-out detector.
 */
function routeMessage(text, config) {
  const clean = String(text || '');
  const deptKeys = config.departments.map((d) => d.key);

  // Explicit #mention fan-out (e.g. "#research #build compare caching strategies")
  const mentioned = [];
  for (const key of deptKeys) {
    if (new RegExp(`(^|\\s)#${key}\\b`, 'i').test(clean)) mentioned.push(key);
  }
  if (mentioned.length > 0) {
    return { mode: mentioned.length > 1 ? 'fanout' : 'direct', targets: mentioned, reason: 'explicit-mention' };
  }

  // Keyword scoring for #memory front-door auto-routing
  const lower = clean.toLowerCase();
  const defaultDoor = (config.commandRoom && config.commandRoom.name) || 'memory';
  let bestKey = defaultDoor;
  let bestScore = 0;
  for (const dept of config.departments) {
    const score = (dept.keywords || []).reduce((acc, kw) => acc + (lower.includes(kw.toLowerCase()) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      bestKey = dept.key;
    }
  }
  return { mode: 'auto', targets: [bestKey], reason: bestScore > 0 ? 'keyword-match' : 'default-front-door' };
}

/**
 * 4-second burst coalescer: merges rapid consecutive messages from the owner in the same channel.
 */
class BurstCoalescer {
  constructor(windowMs = 4000, onFlush = () => {}) {
    this.windowMs = windowMs;
    this.onFlush = onFlush;
    this.buckets = new Map();
  }

  push(channelId, messageText, meta = {}) {
    const existing = this.buckets.get(channelId);
    if (existing) {
      clearTimeout(existing.timer);
      existing.parts.push(messageText);
      existing.meta = { ...existing.meta, ...meta };
    } else {
      this.buckets.set(channelId, { parts: [messageText], meta, timer: null });
    }
    const entry = this.buckets.get(channelId);
    entry.timer = setTimeout(() => {
      this.buckets.delete(channelId);
      this.onFlush(channelId, entry.parts.join('\n'), entry.meta);
    }, this.windowMs);
  }
}

class DiscordRestClient {
  constructor(token) {
    this.token = token;
  }

  async request(method, apiPath, body) {
    const res = await fetch(`${DISCORD_API}${apiPath}`, {
      method,
      headers: {
        Authorization: `Bot ${this.token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'DiscordAgentDesk/1.0',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 204) return null;
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (!res.ok) throw new Error(`Discord REST ${method} ${apiPath} failed (${res.status}): ${text.slice(0, 300)}`);
    return json;
  }
}

/**
 * Declarative server sync (--sync-once):
 * Ensures DEPARTMENTS category, ordered department channels, versioned pinned charters,
 * and per-channel webhook personas with pure-Node PNG avatars.
 */
async function syncServer(rest, guildId, config) {
  const channels = await rest.request('GET', `/guilds/${guildId}/channels`);
  let category = channels.find((c) => c.type === 4 && c.name.toUpperCase() === config.categoryName.toUpperCase());
  if (!category) {
    category = await rest.request('POST', `/guilds/${guildId}/channels`, {
      name: config.categoryName,
      type: 4,
    });
  }

  const desired = [
    { key: (config.commandRoom && config.commandRoom.name) || 'memory', ...config.commandRoom },
    ...config.departments,
  ];
  const state = { guildId, categoryId: category.id, channels: {} };

  for (let i = 0; i < desired.length; i++) {
    const spec = desired[i];
    let ch = channels.find((c) => c.type === 0 && c.name === spec.name);
    if (!ch) {
      ch = await rest.request('POST', `/guilds/${guildId}/channels`, {
        name: spec.name,
        type: 0,
        parent_id: category.id,
        position: i,
        topic: spec.topic,
      });
    } else if (ch.parent_id !== category.id || ch.topic !== spec.topic || ch.position !== i) {
      await rest.request('PATCH', `/channels/${ch.id}`, {
        parent_id: category.id,
        position: i,
        topic: spec.topic,
      });
    }

    // Ensure versioned pinned charter
    const pins = await rest.request('GET', `/channels/${ch.id}/pins`);
    const marker = `[charter:${config.version}]`;
    const hasCharter = pins.some((m) => String(m.content || '').includes(marker));
    if (!hasCharter) {
      const msg = await rest.request('POST', `/channels/${ch.id}/messages`, {
        content: `${spec.charter}\n${marker}`,
      });
      await rest.request('PUT', `/channels/${ch.id}/pins/${msg.id}`);
    }

    // Ensure per-channel webhook persona with pure-Node generated PNG avatar
    const hooks = await rest.request('GET', `/channels/${ch.id}/webhooks`);
    let hook = hooks.find((h) => h.name === spec.persona.name);
    const avatar = buildGeometricAvatarDataUri(spec.persona.icon, spec.persona.color, 128);
    if (!hook) {
      hook = await rest.request('POST', `/channels/${ch.id}/webhooks`, {
        name: spec.persona.name,
        avatar,
      });
    }

    state.channels[spec.key] = {
      id: ch.id,
      name: ch.name,
      webhookId: hook.id,
      webhookToken: hook.token,
      persona: spec.persona.name,
    };
  }

  // Register slash commands (/stop, /engine, /tier, /resume)
  const me = await rest.request('GET', '/users/@me');
  const commands = [
    { name: 'stop', description: 'Stop the active agent run in this department channel' },
    {
      name: 'engine',
      description: 'Switch the coding CLI or LLM engine for this channel',
      options: [{ name: 'name', description: 'claude, codex, or gemini', type: 3, required: true }],
    },
    {
      name: 'tier',
      description: 'Switch effort tier (fast or think) for this channel',
      options: [{ name: 'level', description: 'fast or think', type: 3, required: true }],
    },
    { name: 'resume', description: 'Show recent thread turns and resume context for this channel' },
  ];
  await rest.request('PUT', `/applications/${me.id}/guilds/${guildId}/commands`, commands);

  const cacheDir = path.join(ROOT, '.cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, 'discord_channels.json'), JSON.stringify(state, null, 2), 'utf8');
  return state;
}

class DiscordAgentDesk {
  constructor({ config, ownerId, store, rest, state, actions = null }) {
    this.actions = actions;
    this.config = config;
    this.ownerId = String(ownerId || '');
    this.store = store;
    this.rest = rest;
    this.state = state;
    this.channelPrefs = new Map();
    this.activeControllers = new Map();
  }

  isAuthorized(userId) {
    return Boolean(this.ownerId) && String(userId) === this.ownerId;
  }

  getPrefs(channelKey) {
    return this.channelPrefs.get(channelKey) || {
      engine: process.env.AGENT_CLI_ENGINE || 'claude',
      tier: process.env.AGENT_DEFAULT_TIER || 'fast',
    };
  }

  handleSlashCommand(channelKey, commandName, argValue) {
    const prefs = { ...this.getPrefs(channelKey) };
    if (commandName === 'engine') {
      prefs.engine = String(argValue || 'claude').toLowerCase();
      this.channelPrefs.set(channelKey, prefs);
      return `Engine for #${channelKey} set to ${prefs.engine}.`;
    }
    if (commandName === 'tier') {
      prefs.tier = String(argValue || 'fast').toLowerCase() === 'think' ? 'think' : 'fast';
      this.channelPrefs.set(channelKey, prefs);
      return `Effort tier for #${channelKey} set to ${prefs.tier}.`;
    }
    if (commandName === 'stop') {
      const ctrl = this.activeControllers.get(channelKey);
      if (ctrl) {
        ctrl.abort();
        this.activeControllers.delete(channelKey);
        return `Stopped active run in #${channelKey}.`;
      }
      return `No active run in #${channelKey}.`;
    }
    if (commandName === 'resume') {
      const turns = this.store.recent(channelKey, 4);
      if (turns.length === 0) return `No prior turns recorded in #${channelKey}.`;
      return `Recent context in #${channelKey}:\n${turns.map((t) => `- ${t.role}: ${String(t.content).slice(0, 90)}`).join('\n')}`;
    }
    return `Unknown command: /${commandName}`;
  }

  async handlePrompt(channelKey, prompt) {
    if (this.actions) {
      const short = await this.actions.resolve(prompt, { channel: channelKey });
      if (short.handled) return { mode: 'action', results: [], reply: short.reply, tokens_used: 0 };
    }
    const normalizedKey = String(channelKey || '').toLowerCase();
    const isFrontDoor = FRONT_DOOR_ALIASES.has(normalizedKey)
      || (this.config.commandRoom && (this.config.commandRoom.aliases || []).includes(normalizedKey));
    const route = isFrontDoor
      ? routeMessage(prompt, this.config)
      : { mode: 'direct', targets: [channelKey], reason: 'channel-context' };

    const targets = route.targets;
    const results = await Promise.all(targets.map(async (dept) => {
      const prefs = this.getPrefs(dept);
      const history = this.store.recent(dept, 10);
      this.store.append(dept, { role: 'user', content: prompt });
      const controller = new AbortController();
      this.activeControllers.set(dept, controller);
      try {
        const out = await runAgent({
          department: dept,
          prompt,
          history,
          engine: prefs.engine,
          tier: prefs.tier,
          signal: controller.signal,
        });
        this.store.append(dept, { role: 'assistant', content: out.text, engine: out.engine, tier: out.tier });
        return { department: dept, ...out };
      } finally {
        this.activeControllers.delete(dept);
      }
    }));

    if (results.length > 1) {
      const synthesis = results.map((r) => `**#${r.department}**: ${r.text}`).join('\n');
      return { mode: 'fanout', results, reply: `Synthesized across ${results.map((r) => `#${r.department}`).join(', ')}:\n${synthesis}` };
    }
    return { mode: route.mode, results, reply: results[0].text };
  }

  async postPersonaReply(channelKey, content) {
    const ch = this.state?.channels?.[channelKey];
    if (!ch || !this.rest) return;
    const chunks = String(content || '').match(/[\s\S]{1,1900}/g) || ['Done.'];
    for (const chunk of chunks) {
      await fetch(`${DISCORD_API}/webhooks/${ch.webhookId}/${ch.webhookToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: chunk, username: ch.persona }),
      });
    }
  }
}

async function runSelfTest() {
  const config = loadConfig();
  const tmpDir = path.join(ROOT, '.cache', 'selftest-threads');
  fs.rmSync(tmpDir, { recursive: true, force: true });
  const store = new ThreadStore(tmpDir);
  process.env.AGENT_RUNNER = 'mock';

  // 1. Pure-Node PNG avatar generation
  const dataUri = buildGeometricAvatarDataUri('build', '#047857', 128);
  if (!dataUri.startsWith('data:image/png;base64,')) throw new Error('Avatar PNG failed');

  // 2. Owner ID lock
  const desk = new DiscordAgentDesk({ config, ownerId: 'owner-123', store });
  if (!desk.isAuthorized('owner-123') || desk.isAuthorized('stranger-999')) {
    throw new Error('Owner lock failed');
  }

  // 3. Auto-routing from #memory (aliases preserved) & parallel #mention fan-out
  const r1 = routeMessage('Debug the deploy script and API tests', config);
  if (r1.targets[0] !== 'build') throw new Error(`Expected build, got ${r1.targets[0]}`);
  const r2 = routeMessage('#research #operations compare cloud hosting cost benchmarks', config);
  if (r2.mode !== 'fanout' || r2.targets.length !== 2) throw new Error('Fan-out routing failed');

  // 4. Slash commands + isolated JSONL thread storage
  desk.handleSlashCommand('build', 'engine', 'codex');
  desk.handleSlashCommand('build', 'tier', 'think');
  const res = await desk.handlePrompt('memory', '#research #build evaluate static site caching');
  const resAlias = await desk.handlePrompt('orchestrator', 'Debug the deploy script and API tests');
  if (resAlias.results[0].department !== 'build') throw new Error('Front-door alias routing failed');
  if (res.mode !== 'fanout' || res.results.length !== 2) throw new Error('Fan-out execution failed');
  if (store.recent('build', 5).length < 2) throw new Error('Thread store failed');

  // 5. Burst coalescing
  let coalesced = '';
  await new Promise((resolve) => {
    const c = new BurstCoalescer(30, (_ch, merged) => { coalesced = merged; resolve(); });
    c.push('ch-1', 'first line');
    c.push('ch-1', 'second line');
  });
  if (coalesced !== 'first line\nsecond line') throw new Error('Burst coalescing failed');

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('DISCORD_SELFTEST_OK');
  return true;
}

function projectRooms(config, state, rest, defaults) {
  const data = process.env.DISCORD_DATA_DIR || path.join(ROOT, 'data');
  fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  const store = new ProjectStore(path.join(data, 'projects.sqlite'));
  const rooms = new ProjectRooms({ config: config.projects, store, state, rest, run: runAgent, defaults });
  return { rooms, store };
}

async function mirrorProject(fn, project, content) {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token || !fn || !project || !content?.trim()) throw new Error('Expected bot token and --mirror FUNCTION PROJECT CONTENT');
  const state = JSON.parse(fs.readFileSync(path.join(ROOT, '.cache', 'discord_channels.json'), 'utf8'));
  const { rooms, store } = projectRooms(loadConfig(), state, new DiscordRestClient(token));
  try { return await rooms.mirror(fn, project, content); }
  finally { store.close(); }
}

async function startGateway() {
  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  const ownerId = process.env.DISCORD_OWNER_ID;
  if (!token || !guildId || !ownerId) {
    console.error('Missing DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, or DISCORD_OWNER_ID in .env. Run `npm run setup` first.');
    process.exit(1);
  }
  const config = loadConfig();
  const rest = new DiscordRestClient(token);
  const state = await syncServer(rest, guildId, config);
  const store = new ThreadStore(path.join(ROOT, 'data', 'threads'));
  const dataDir = process.env.DISCORD_DATA_DIR || path.join(ROOT, 'data');
  const actions = process.env.DISCORD_ZERO_TOKEN_ACTIONS === '0' ? null
    : createActionShortCircuit({ board: new TaskBoard({ filePath: path.join(dataDir, 'task-board.json') }) });
  const desk = new DiscordAgentDesk({ config, ownerId, store, rest, state, actions });

  const { rooms, store: projectStore } = projectRooms(config, state, rest, key => desk.getPrefs(key));
  const pendingMessages = new Set();
  const idToKey = new Map(Object.entries(state.channels).map(([k, v]) => [v.id, k]));
  const burstMs = Number(process.env.DISCORD_BURST_MS) || 4000;
  const coalescer = new BurstCoalescer(burstMs, async (channelId, mergedText) => {
    const key = idToKey.get(channelId);
    if (!key) return;
    try {
      const out = await desk.handlePrompt(key, mergedText);
      const replyChannel = out.mode === 'auto' && out.results[0]?.department ? out.results[0].department : key;
      await desk.postPersonaReply(replyChannel, out.reply);
    } catch (err) {
      await desk.postPersonaReply(key, `Run failed: ${err.message}`);
    }
  });

  const ws = new WebSocket(GATEWAY_URL);
  let seq = null;
  let hbTimer = null;

  ws.addEventListener('message', async (ev) => {
    const payload = JSON.parse(String(ev.data));
    if (payload.s !== null && payload.s !== undefined) seq = payload.s;
    if (payload.op === 10) {
      hbTimer = setInterval(() => ws.send(JSON.stringify({ op: 1, d: seq })), payload.d.heartbeat_interval);
      ws.send(JSON.stringify({
        op: 2,
        d: {
          token,
          intents: (1 << 0) | (1 << 9) | (1 << 15), // GUILDS | GUILD_MESSAGES | MESSAGE_CONTENT
          properties: { os: process.platform, browser: 'discord-agent', device: 'discord-agent' },
        },
      }));
    } else if (payload.t === 'READY') {
      console.log(`Discord Agent Desk online as ${payload.d.user.username} (${Object.keys(state.channels).length} channels synced)`);
    } else if (payload.t === 'MESSAGE_CREATE') {
      const msg = payload.d;
      if (!msg || msg.author?.bot || !desk.isAuthorized(msg.author?.id)) return;
      if (msg.guild_id !== guildId || !msg.content?.trim()) return;
      const key = idToKey.get(msg.channel_id);
      const processing = rooms.handle(msg, key);
      pendingMessages.add(processing);
      try {
        if (!await processing && key) coalescer.push(msg.channel_id, msg.content);
      } catch (error) {
        console.error('Project room processing failed:', error.message);
      } finally { pendingMessages.delete(processing); }
    } else if (payload.t === 'INTERACTION_CREATE') {
      const ix = payload.d;
      const userId = ix.member?.user?.id || ix.user?.id;
      if (!desk.isAuthorized(userId) || ix.guild_id !== guildId || ix.type !== 2) return;
      const key = idToKey.get(ix.channel_id);
      const cmd = ix.data?.name || '';
      const arg = ix.data?.options?.[0]?.value || '';
      const reply = rooms.handleSlashCommand(ix.channel_id, cmd)
        ?? (key ? desk.handleSlashCommand(key, cmd, arg) : 'Open an enabled department or project channel.');
      await rest.request('POST', `/interactions/${ix.id}/${ix.token}/callback`, {
        type: 4,
        data: { content: reply, flags: 64, allowed_mentions: { parse: [] } },
      });
    }
  });

  ws.addEventListener('close', () => {
    if (hbTimer) clearInterval(hbTimer);
    void Promise.allSettled([...pendingMessages]).then(() => projectStore.close());
    console.log('Gateway disconnected. Reconnecting in 5s...');
    setTimeout(startGateway, 5000);
  });
}

function printUsage() {
  console.log([
    'Usage: node src/daemon.cjs [options]',
    '',
    'Options:',
    '  -h, --help                         Show this help message and exit',
    '  --sync-once                        Provision channels, charters, and webhooks once',
    '  --selftest                         Run the offline self-test suite',
    '  --mirror <fn> <project> <content>  Mirror a message into a project room',
    '',
    'Environment:',
    '  DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_OWNER_ID (required for live/sync modes)',
    '  DISCORD_DATA_DIR (default: ./data), DISCORD_CONFIG (default: ./departments.json)',
  ].join('\n'));
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    printUsage();
    process.exit(0);
  }
  if (args[0] === '--mirror') {
    mirrorProject(args[1], args[2], args.slice(3).join(' '))
      .then(result => console.log(JSON.stringify(result)))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  } else if (args.includes('--selftest')) {
    runSelfTest().catch((e) => { console.error(e); process.exit(1); });
  } else if (args.includes('--sync-once')) {
    const token = process.env.DISCORD_BOT_TOKEN;
    const guildId = process.env.DISCORD_GUILD_ID;
    if (!token || !guildId) {
      console.error('Set DISCORD_BOT_TOKEN and DISCORD_GUILD_ID in .env before running --sync-once.');
      process.exit(1);
    }
    syncServer(new DiscordRestClient(token), guildId, loadConfig())
      .then((st) => console.log(`Synced ${Object.keys(st.channels).length} channels.`))
      .catch((e) => { console.error(e.message); process.exit(1); });
  } else {
    startGateway().catch((e) => { console.error(e.message); process.exit(1); });
  }
}

module.exports = { loadConfig, routeMessage, BurstCoalescer, DiscordAgentDesk, runSelfTest };
