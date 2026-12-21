'use strict';

const { DatabaseSync } = require('node:sqlite');

const slug = /^[a-z][a-z0-9-]{0,62}$/;
const snowflake = /^\d{1,20}$/;

class ProjectStore {
  constructor(filename) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS bindings (
        function TEXT NOT NULL, project TEXT NOT NULL, thread TEXT UNIQUE,
        PRIMARY KEY (function, project)
      );
      CREATE TABLE IF NOT EXISTS project_turns (
        seq INTEGER PRIMARY KEY, function TEXT NOT NULL, project TEXT NOT NULL,
        message TEXT UNIQUE, role TEXT NOT NULL, content TEXT NOT NULL
      );`);
  }

  close() { this.db.close(); }

  thread(fn, project) {
    return this.db.prepare('SELECT thread FROM bindings WHERE function=? AND project=?').get(fn, project)?.thread;
  }

  find(thread) {
    return this.db.prepare('SELECT function AS fn, project FROM bindings WHERE thread=?').get(thread);
  }

  claim(fn, project) {
    return Boolean(this.db.prepare("INSERT OR IGNORE INTO bindings VALUES (?, ?, NULL)").run(fn, project).changes);
  }

  bind(fn, project, thread) {
    this.db.prepare(`INSERT INTO bindings VALUES (?, ?, ?)
      ON CONFLICT(function, project) DO UPDATE SET thread=excluded.thread`).run(fn, project, thread);
  }

  turn(fn, project, message, role, content) {
    const result = this.db.prepare('INSERT OR IGNORE INTO project_turns VALUES (NULL, ?, ?, ?, ?, ?)')
      .run(fn, project, message ?? null, role, content);
    return Boolean(result.changes);
  }

  history(fn, project, replyTo) {
    const recent = this.db.prepare(`SELECT role, content, message FROM project_turns
      WHERE function=? AND project=? ORDER BY seq DESC LIMIT 10`).all(fn, project).reverse();
    if (!replyTo) return recent;
    const linked = recent.find(turn => turn.message === replyTo) ??
      this.db.prepare(`SELECT role, content, message FROM project_turns
        WHERE function=? AND project=? AND message=?`).get(fn, project, replyTo);
    return linked ? [...recent.filter(turn => turn.message !== replyTo), linked] : recent;
  }
}

class ProjectRooms {
  #pending = new Map();
  #active = new Map();

  constructor({ config = [], store, state, rest, run, defaults = () => ({}) }) {
    this.config = new Map();
    for (const spec of config) {
      const channel = spec.channelId ?? spec.threadId;
      if (!slug.test(spec.function) || !slug.test(spec.project) ||
          (spec.channelId !== undefined && spec.threadId !== undefined) ||
          (channel !== undefined && !snowflake.test(channel))) {
        throw new Error('Invalid project room configuration');
      }
      const key = this.key(spec.function, spec.project);
      if (spec.coordinator && (!slug.test(spec.coordinator) ||
          (Object.hasOwn(spec.agents ?? {}, spec.coordinator) && spec.agents[spec.coordinator].active !== true))) {
        throw new Error('Configured project coordinator must be active');
      }
      if (this.config.has(key)) throw new Error('Duplicate project room');
      this.config.set(key, spec);
      if (spec.enabled && channel) store.bind(spec.function, spec.project, String(channel));
    }
    Object.assign(this, { store, state, rest, run, defaults });
  }

  key(fn, project) { return fn + '/' + project; }

  get(fn, project) {
    const spec = this.config.get(this.key(fn, project));
    return spec?.enabled === true ? spec : null;
  }

  async threadFor(spec) {
    const { function: fn, project } = spec;
    const stored = this.store.thread(fn, project);
    if (stored) return stored;
    const key = this.key(fn, project);
    if (this.#pending.has(key)) return this.#pending.get(key);
    const parent = this.state.channels[fn]?.id;
    if (!parent) throw new Error('Project room needs a synced parent function channel');
    if (!this.store.claim(fn, project)) throw new Error('Project thread creation is pending. Reconcile with threadId if interrupted.');
    const pending = (async () => {
      const thread = await this.rest.request('POST', `/channels/${parent}/threads`, {
        name: project, type: 11, auto_archive_duration: 1440
      });
      if (!snowflake.test(thread?.id)) throw new Error('Discord did not return a thread ID');
      this.store.bind(fn, project, thread.id);
      return thread.id;
    })();
    this.#pending.set(key, pending);
    try { return await pending; }
    finally { this.#pending.delete(key); }
  }

  async post(thread, content, { replyTo, silent = false } = {}) {
    const messages = [];
    for (const chunk of String(content).match(/[\s\S]{1,1900}/g) ?? []) {
      messages.push(await this.rest.request('POST', `/channels/${thread}/messages`, {
        content: chunk, allowed_mentions: { parse: [], replied_user: false },
        ...(silent ? { flags: 4096 } : {}),
        ...(replyTo && !messages.length ? { message_reference: { message_id: replyTo, fail_if_not_exists: false } } : {})
      }));
    }
    return messages;
  }

  async mirror(fn, project, content) {
    const spec = this.get(fn, project);
    if (!spec) throw new Error('Project room is disabled or unknown');
    const thread = await this.threadFor(spec);
    const messages = await this.post(thread, content, { silent: true });
    for (const message of messages) this.store.turn(fn, project, message.id, 'assistant', message.content ?? content);
    return { thread, messages: messages.map(message => message.id) };
  }

  handleSlashCommand(channel, command) {
    const bound = this.store.find(channel);
    if (!bound) return null;
    if (!this.get(bound.fn, bound.project)) return 'This project room is disabled.';
    if (command === 'stop') {
      const active = this.#active.get(this.key(bound.fn, bound.project));
      if (!active?.size) return 'No active run in this project.';
      for (const controller of active) controller.abort();
      return 'Stopped active runs in this project.';
    }
    if (command !== 'resume') return 'This command is available in department channels. Set project runner preferences in the project configuration.';
    const turns = this.store.history(bound.fn, bound.project).slice(-4);
    if (!turns.length) return 'No prior turns in this project.';
    return `Recent project turns:\n${turns.map(turn => `- ${turn.role}: ${turn.content.slice(0, 90)}`).join('\n')}`;
  }

  async handle(msg, channelKey) {
    const bound = this.store.find(msg.channel_id);
    const directive = /^\/project\s+([a-z][a-z0-9-]{0,62})\s+([\s\S]+)$/.exec(msg.content ?? '');
    const fn = bound?.fn ?? channelKey;
    const project = bound?.project ?? directive?.[1];
    if (!project) return false;
    const spec = this.get(fn, project);
    if (!spec) return Boolean(bound || directive);
    const prompt = bound ? msg.content : directive[2];
    if (!prompt?.trim()) return true;
    const thread = await this.threadFor(spec);
    const history = this.store.history(fn, project, bound ? msg.message_reference?.message_id : null);
    if (!this.store.turn(fn, project, msg.id, 'user', prompt)) return true;
    const mention = /^@([a-z][a-z0-9-]{0,62})(?=\s|$)/i;
    const agents = spec.agents ?? {};
    const specialist = value => {
      const id = mention.exec(value)?.[1]?.toLowerCase();
      return id && Object.hasOwn(agents, id) && agents[id].active === true ? id : null;
    };
    const coordinator = spec.coordinator ?? 'coordinator';
    let agent = specialist(prompt) ?? coordinator;
    const visited = new Set();
    let input = prompt;
    const key = this.key(fn, project);
    const controller = new AbortController();
    const active = this.#active.get(key) ?? new Set();
    active.add(controller);
    this.#active.set(key, active);
    try {
      let reply = '';
      for (let hops = 0; hops <= 3; hops++) {
        visited.add(agent);
        const preferences = Object.hasOwn(agents, agent) ? agents[agent] : {};
        const out = await this.run({
          department: agent, prompt: input, history, ...this.defaults(fn), signal: controller.signal,
          scopeKey: `discord:project:${fn}:${project}`,
          instructions: preferences.instructions,
          specialists: Object.entries(agents).filter(([id, row]) => row.active === true && !visited.has(id))
            .map(([id]) => id),
          ...(preferences.engine ? { engine: preferences.engine } : {}),
          ...(preferences.tier ? { tier: preferences.tier } : {})
        });
        if (controller.signal.aborted) return true;
        reply = out.text;
        const next = specialist(out.handoff ? '@' + out.handoff : reply);
        if (hops === 3 || !next || visited.has(next)) break;
        input = `Project request:\n${prompt}\n\nHandoff from ${agent}:\n${reply}`;
        agent = next;
      }
      const replies = await this.post(thread, reply, { replyTo: bound ? msg.id : null });
      for (const response of replies) this.store.turn(fn, project, response.id, 'assistant', response.content ?? reply);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      active.delete(controller);
      if (!active.size) this.#active.delete(key);
    }
    return true;
  }
}

module.exports = { ProjectStore, ProjectRooms };
