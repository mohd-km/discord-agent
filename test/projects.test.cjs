'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ProjectRooms, ProjectStore } = require('../src/projects.cjs');

function setup(t, run, extra = {}) {
  const store = new ProjectStore(':memory:');
  t.after(() => store.close());
  let id = 50;
  const requests = [];
  const rooms = new ProjectRooms({ store, state: { channels: { build: { id: '123' } } },
    rest: { async request(method, endpoint, body) {
      requests.push({ method, endpoint, body });
      return { id: String(++id), content: body.content };
    } },
    config: [{ enabled: true, function: 'build', project: 'bridge', ...extra }], run });
  return { rooms, store, requests };
}

test('creates a project thread lazily and once, and mirrors silently without running an agent', async t => {
  const { rooms, store, requests } = setup(t, () => assert.fail('Mirroring must not dispatch'));
  assert.equal(store.thread('build', 'bridge'), undefined);
  const results = await Promise.all(['first', 'second'].map(content => rooms.mirror('build', 'bridge', content)));
  assert.deepEqual(results.map(row => row.thread), ['51', '51']);
  assert.equal(requests.filter(row => row.endpoint.endsWith('/threads')).length, 1);
  assert.equal(requests[1].body.flags, 4096);
  assert.deepEqual(requests[1].body.allowed_mentions.parse, []);
});

test('Reply keeps the referenced project turn and packages scoped history for the coordinator', async t => {
  const { rooms, store, requests } = setup(t, async args => {
    assert.equal(args.department, 'coordinator');
    assert.equal(args.history.at(-1).content, 'old');
    assert.equal(args.history.some(turn => turn.content === 'other project'), false);
    return { text: 'reply' };
  }, { threadId: '900' });
  store.turn('build', 'bridge', '10', 'assistant', 'old');
  store.turn('build', 'other', '20', 'assistant', 'other project');
  for (let i = 0; i < 10; i++) store.turn('build', 'bridge', String(100 + i), 'assistant', 'new');
  const msg = { id: '777', channel_id: '900', content: 'follow up', message_reference: { message_id: '10' } };
  assert.equal(await rooms.handle(msg), true);
  await rooms.handle(msg);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.message_reference.message_id, '777');
});

test('specialist chains cap at three handoffs and skip inactive agents', async t => {
  const ran = [];
  const next = { coordinator: 'a', a: 'b', b: 'c', c: 'd' };
  const { rooms } = setup(t, async ({ department }) => {
    ran.push(department);
    return { text: '@' + next[department] };
  }, { agents: { a: { active: true }, b: { active: true }, c: { active: true }, d: { active: true }, paused: {} } });
  await rooms.handle({ id: '1', channel_id: '123', content: '/project bridge @paused inspect' }, 'build');
  assert.deepEqual(ran, ['coordinator', 'a', 'b', 'c']);
});

test('uses an existing dedicated project channel and its configured role instructions', async t => {
  const { rooms, requests } = setup(t, async args => {
    assert.equal(args.department, 'qa');
    assert.equal(args.instructions, 'Check the release evidence.');
    assert.equal(args.scopeKey, 'discord:project:build:bridge');
    return { text: 'Checked' };
  }, { channelId: '900', agents: { qa: { active: true, instructions: 'Check the release evidence.' } } });
  assert.equal(await rooms.handle({ id: '1', channel_id: '900', content: '@qa Verify' }), true);
  assert.deepEqual(requests.map(request => request.endpoint), ['/channels/900/messages']);
});

test('project resume exposes only turns from the bound project', t => {
  const { rooms, store } = setup(t, () => {}, { channelId: '900' });
  store.turn('build', 'bridge', '1', 'user', 'Project turn');
  store.turn('build', 'other', '2', 'user', 'Different project');
  assert.match(rooms.handleSlashCommand('900', 'resume'), /Project turn/);
  assert.doesNotMatch(rooms.handleSlashCommand('900', 'resume'), /Different project/);
  assert.match(rooms.handleSlashCommand('900', 'engine'), /department channels/);
  assert.equal(rooms.handleSlashCommand('999', 'resume'), null);
});

test('project stop cancels a room run before a reply is posted', async t => {
  const started = Promise.withResolvers();
  const { rooms, requests } = setup(t, ({ signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    started.resolve();
  }), { channelId: '900' });
  const result = rooms.handle({ id: '1', channel_id: '900', content: 'Work in this room' });
  await started.promise;
  assert.equal(rooms.handleSlashCommand('999', 'stop'), null);
  assert.match(rooms.handleSlashCommand('900', 'stop'), /Stopped/);
  assert.equal(await result, true);
  assert.equal(requests.length, 0);
});
