'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TaskBoard, parseListCommand, LISTS } = require('../src/tasks-sync.cjs');
const { buildProjectFirstLayout, toProjectRoomConfig, mirrorTargets } = require('../src/workspace.cjs');
const { ioRegisterWaiting, ioClearWaiting, createSendGate, createActionShortCircuit } = require('../src/io-gate.cjs');
const { loadChannelRegistry, ApprovalClearingBus } = require('../src/io-channels.cjs');
const { DiscordAgentDesk } = require('../src/daemon.cjs');
const { ThreadStore } = require('../src/store.cjs');

const registry = loadChannelRegistry(path.join(__dirname, '..', 'channels.example.json'));
const counter = () => { let n = 0; return () => `id${++n}`; };
const clock = () => { let n = 0; return () => new Date(Date.UTC(2027, 0, 1, 0, 0, ++n)).toISOString(); };

test('three lists exist and reject unknown lists', () => {
  assert.deepEqual([...LISTS], ['tasks', 'ideas', 'notes']);
  const board = new TaskBoard({ newId: counter(), now: clock() });
  assert.throws(() => board.add('research', 'x'), /Unknown list/);
  assert.throws(() => board.add('tasks', '  '), /required/);
  assert.throws(() => board.add('tasks', 'x', { project: 'Bad Slug' }), /slug/);
});

test('parseListCommand routes typed prefixes to the right list and project', () => {
  assert.deepEqual(parseListCommand('task: ship it'), { list: 'tasks', project: null, text: 'ship it' });
  assert.deepEqual(parseListCommand('Idea @bridge: cache layer'), { list: 'ideas', project: 'bridge', text: 'cache layer' });
  assert.deepEqual(parseListCommand('note - call back at 5'), { list: 'notes', project: null, text: 'call back at 5' });
  assert.equal(parseListCommand('what is the weather'), null);
});

test('board filters by project, hides done and removed items, and persists', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'board-')), 'b.json');
  const board = new TaskBoard({ filePath: file, newId: counter(), now: clock() });
  const a = board.add('tasks', 'one', { project: 'bridge' });
  board.add('tasks', 'two', { project: 'other' });
  const c = board.add('tasks', 'three', { project: 'bridge' });
  board.complete('tasks', a.id);
  board.remove('tasks', c.id);
  assert.deepEqual(board.list('tasks', { project: 'bridge' }), []);
  assert.equal(board.list('tasks', { project: 'bridge', includeDone: true }).length, 1);
  const reopened = new TaskBoard({ filePath: file });
  assert.equal(reopened.list('tasks').length, 1);
});

test('two-way merge is newest-wins, carries deletes, and reaches parity', () => {
  const now = clock();
  const a = new TaskBoard({ newId: counter(), now });
  const b = new TaskBoard({ newId: () => 'remote1', now });
  const shared = a.add('ideas', 'shared idea');
  b.merge(a.snapshot());
  a.complete('ideas', shared.id);
  b.add('notes', 'only on b');
  assert.equal(TaskBoard.parity(a.snapshot(), b.snapshot()).in_sync, false);
  const r1 = b.merge(a.snapshot());
  const r2 = a.merge(b.snapshot());
  assert.equal(r1.updated, 1);
  assert.equal(r2.added, 1);
  assert.equal(TaskBoard.parity(a.snapshot(), b.snapshot()).in_sync, true);
  b.remove('ideas', shared.id);
  a.merge(b.snapshot());
  assert.equal(a.list('ideas', { includeDone: true }).length, 0);
  assert.throws(() => a.merge({ schema: 'nope' }), /schema/);
});

test('project-first layout derives rooms from the workspace and guards slugs', () => {
  const layout = buildProjectFirstLayout({ projects: [
    { slug: 'zeta', functions: ['build'] },
    { slug: 'bridge', functions: ['build', 'research', 'build'] },
    { slug: 'paused', enabled: false, functions: ['build'] },
  ] }, { functions: ['build', 'research'] });
  assert.deepEqual(layout.projects.map((p) => p.slug), ['bridge', 'zeta']);
  assert.deepEqual(layout.projects[0].rooms.map((r) => r.key), ['build/bridge', 'research/bridge']);
  assert.equal(toProjectRoomConfig(layout).length, 3);
  assert.deepEqual(mirrorTargets(layout, 'bridge', ['research']).map((r) => r.key), ['research/bridge']);
  assert.deepEqual(mirrorTargets(layout, 'missing'), []);
  assert.throws(() => buildProjectFirstLayout({ projects: [{ slug: 'council', functions: [] }] }), /reserved/);
  assert.throws(() => buildProjectFirstLayout({ projects: [{ slug: 'a', functions: [] }, { slug: 'a', functions: [] }] }), /Duplicate/);
  assert.throws(() => buildProjectFirstLayout({ projects: [{ slug: 'a', functions: ['nope'] }] }, { functions: ['build'] }), /unknown function/);
});

test('send gate fails closed, formats, chunks and dedupes', async () => {
  const sent = [];
  let t = 1000;
  const gate = createSendGate({ registry, adapters: { discord: async (m) => sent.push(m.chunk) }, now: () => t });
  assert.equal((await gate.send('nowhere', 'hi')).blocked, 'unknown_channel');
  const retiredId = Object.keys(registry.channels).find((k) => registry.channels[k].status === 'retired');
  assert.equal((await gate.send(retiredId, 'hi')).blocked, 'channel_retired');
  assert.equal((await gate.send('web_app', 'hi')).blocked, 'no_adapter');
  assert.equal((await gate.send('discord', '   ')).blocked, 'empty');
  const ok = await gate.send('discord', 'Pass rate 98.6%.');
  assert.equal(ok.ok, true);
  assert.equal(ok.tokens_used, 0);
  assert.equal(sent[0], 'Pass rate 99%.');
  assert.equal((await gate.send('discord', 'Pass rate 98.6%.')).blocked, 'duplicate');
  t += 60000;
  assert.equal((await gate.send('discord', 'Pass rate 98.6%.')).ok, true);
  assert.throws(() => createSendGate({ registry: {} }), /registry/);
});

test('waiting register and clear helpers settle a card from another surface with zero tokens', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
  const bus = new ApprovalClearingBus({ registry, ledgerPath: path.join(dir, 'l.json'), approvalsDir: path.join(dir, 'a') });
  ioRegisterWaiting(bus, { itemId: 'c1', channel: 'discord', ref: { channel_id: '1', message_id: '2' } });
  const deleted = [];
  const receipt = await ioClearWaiting(bus, { itemId: 'c1', sourceChannel: 'web_app', decision: 'approved', onDeleteCard: async (t) => { deleted.push(t.message_id); return { ok: true }; } });
  assert.equal(receipt.ok, true);
  assert.equal(receipt.tokens_used, 0);
  assert.deepEqual(deleted, ['2']);
  assert.throws(() => ioRegisterWaiting({}, { itemId: 'x', channel: 'discord' }), /ApprovalClearingBus/);
});

test('action short-circuit handles typed commands without calling the runner', async () => {
  const board = new TaskBoard({ newId: counter(), now: clock() });
  const sc = createActionShortCircuit({ board, actions: { ping: async (arg) => `pong ${arg}`.trim() } });
  const a = await sc.resolve('task @bridge: write docs');
  assert.equal(a.handled, true);
  assert.equal(a.tokens_used, 0);
  assert.equal(board.list('tasks', { project: 'bridge' }).length, 1);
  assert.equal((await sc.resolve('do: ping now')).reply, 'pong now');
  assert.equal((await sc.resolve('do: unknown thing')).handled, false);
  assert.equal((await sc.resolve('explain the build failure')).handled, false);
  assert.equal((await sc.resolve('')).handled, false);
});

test('desk answers typed actions with zero runner calls and falls through otherwise', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
  process.env.AGENT_RUNNER = 'mock';
  const actions = createActionShortCircuit({ board: new TaskBoard({ filePath: path.join(dir, 'b.json') }) });
  const desk = new DiscordAgentDesk({ config: { departments: [] }, ownerId: '1', store: new ThreadStore(dir), rest: null, state: {}, actions });
  const out = await desk.handlePrompt('build', 'idea: try a cache');
  assert.equal(out.mode, 'action');
  assert.equal(out.tokens_used, 0);
  assert.match(out.reply, /Added to ideas/);
  const fallthrough = await desk.handlePrompt('build', 'summarise the failing tests');
  assert.notEqual(fallthrough.mode, 'action');
});
