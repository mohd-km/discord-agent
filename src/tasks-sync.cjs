'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/**
 * Three-list task board with two-way merge.
 * Lists: tasks (things to do), ideas (things to consider), notes (things to keep).
 * Every item can carry a project slug, so a project room can show its own slice.
 * Merge is newest-write-wins per item id, with tombstones so deletes travel too.
 * Works alone (local JSON file) or paired with any store that can export the same snapshot shape.
 */
const LISTS = Object.freeze(['tasks', 'ideas', 'notes']);
const SLUG = /^[a-z][a-z0-9-]{0,62}$/;
const PREFIX = /^\s*(task|todo|idea|note)\s*(?:@([a-z][a-z0-9-]{0,62}))?\s*[:\-]\s*(.+)$/is;
const PREFIX_TO_LIST = { task: 'tasks', todo: 'tasks', idea: 'ideas', note: 'notes' };

function assertList(list) {
  if (!LISTS.includes(list)) throw new Error(`Unknown list '${list}'. Use one of: ${LISTS.join(', ')}`);
}

/** Parse "task: buy milk", "idea @bridge: cache layer", "note - call back" into a list entry, or null. */
function parseListCommand(text) {
  const m = PREFIX.exec(String(text || ''));
  if (!m) return null;
  return { list: PREFIX_TO_LIST[m[1].toLowerCase()], project: m[2] ? m[2].toLowerCase() : null, text: m[3].trim() };
}

class TaskBoard {
  constructor({ filePath = null, now = () => new Date().toISOString(), newId = () => crypto.randomBytes(6).toString('hex') } = {}) {
    this.filePath = filePath ? path.resolve(filePath) : null;
    this.now = now;
    this.newId = newId;
    this.data = this.#load();
  }

  #empty() {
    return { schema: 'task-board-v1', lists: { tasks: {}, ideas: {}, notes: {} } };
  }

  #load() {
    if (!this.filePath) return this.#empty();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (parsed?.schema === 'task-board-v1' && parsed.lists) {
        for (const l of LISTS) parsed.lists[l] ||= {};
        return parsed;
      }
    } catch {}
    return this.#empty();
  }

  #save() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  add(list, text, { project = null } = {}) {
    assertList(list);
    const body = String(text || '').trim();
    if (!body) throw new Error('Item text is required');
    if (project !== null && !SLUG.test(project)) throw new Error('Invalid project slug');
    const item = { id: this.newId(), text: body, project, done: false, deleted: false, updated_at: this.now() };
    this.data.lists[list][item.id] = item;
    this.#save();
    return item;
  }

  #touch(list, id, patch) {
    assertList(list);
    const item = this.data.lists[list][id];
    if (!item || item.deleted) return null;
    Object.assign(item, patch, { updated_at: this.now() });
    this.#save();
    return item;
  }

  complete(list, id) { return this.#touch(list, id, { done: true }); }
  remove(list, id) { return this.#touch(list, id, { deleted: true }); }

  list(list, { project = undefined, includeDone = false } = {}) {
    assertList(list);
    return Object.values(this.data.lists[list])
      .filter((i) => !i.deleted && (includeDone || !i.done) && (project === undefined || i.project === project))
      .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
  }

  snapshot() {
    return JSON.parse(JSON.stringify(this.data));
  }

  /** Two-way merge of a remote snapshot into this board. Newest updated_at wins; ties keep local. */
  merge(remote) {
    if (remote?.schema !== 'task-board-v1') throw new Error('Unsupported snapshot schema');
    const result = { added: 0, updated: 0, kept: 0 };
    for (const l of LISTS) {
      for (const [id, theirs] of Object.entries(remote.lists?.[l] || {})) {
        const mine = this.data.lists[l][id];
        if (!mine) { this.data.lists[l][id] = { ...theirs }; result.added++; }
        else if (String(theirs.updated_at) > String(mine.updated_at)) { this.data.lists[l][id] = { ...theirs }; result.updated++; }
        else result.kept++;
      }
    }
    this.#save();
    return result;
  }

  /** Parity check between two boards: returns per-list ids that differ (missing or different content). */
  static parity(a, b) {
    const diff = {};
    for (const l of LISTS) {
      const ids = new Set([...Object.keys(a.lists[l] || {}), ...Object.keys(b.lists[l] || {})]);
      diff[l] = [...ids].filter((id) => {
        const x = a.lists[l][id];
        const y = b.lists[l][id];
        return !x || !y || x.text !== y.text || x.done !== y.done || x.deleted !== y.deleted || x.project !== y.project;
      });
    }
    return { in_sync: LISTS.every((l) => diff[l].length === 0), diff };
  }
}

module.exports = { LISTS, TaskBoard, parseListCommand };
