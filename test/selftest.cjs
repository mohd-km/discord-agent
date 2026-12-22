'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig, routeMessage, BurstCoalescer, DiscordAgentDesk, runSelfTest } = require('../src/daemon.cjs');
const { buildGeometricAvatarPng } = require('../src/avatar.cjs');
const { ThreadStore } = require('../src/store.cjs');
const os = require('os');
const path = require('path');
const fs = require('fs');

test('pure-Node PNG avatar generator produces valid PNG signature and bytes', () => {
  const buf = buildGeometricAvatarPng('research', '#1d4ed8', 64);
  assert.equal(buf[0], 137);
  assert.equal(buf[1], 80);
  assert.equal(buf[2], 78);
  assert.equal(buf[3], 71);
  assert.ok(buf.length > 200);
});

test('auto-router maps #memory front door (preserving mkm/orchestrator aliases) to 5 specialist departments and detects parallel #mention fan-out', () => {
  const cfg = loadConfig();
  assert.equal(cfg.commandRoom.name, 'memory');
  assert.deepEqual(cfg.commandRoom.aliases, ['mkm', 'memory', 'orchestrator']);
  assert.deepEqual(cfg.departments.map((d) => d.key).sort(), ['build', 'health', 'network', 'operations', 'research']);
  assert.equal(cfg.projectsCategory.councilRoom.name, 'council');
  assert.equal(cfg.projectsCategory.councilRoom.position, 0);
  assert.equal(cfg.projectsCategory.councilRoom.mirrorMode, 'fail-open');
  assert.equal(cfg.conversationPolicy, 'two-way-conversation-only');

  const r1 = routeMessage('Check my recurring budget and subscription invoices', cfg);
  assert.equal(r1.targets[0], 'operations');

  const r2 = routeMessage('Log my morning run and protein intake', cfg);
  assert.equal(r2.targets[0], 'health');

  const r3 = routeMessage('#research #build evaluate local vector index tradeoffs', cfg);
  assert.equal(r3.mode, 'fanout');
  assert.deepEqual(r3.targets, ['research', 'build']);

  const r4 = routeMessage('Good morning', cfg);
  assert.equal(r4.targets[0], 'memory');
});

test('owner ID lock rejects strangers and slash commands update channel preferences', async () => {
  const cfg = loadConfig();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-desk-'));
  process.env.AGENT_RUNNER = 'mock';
  try {
    const desk = new DiscordAgentDesk({ config: cfg, ownerId: 'owner-42', store: new ThreadStore(dir) });
    assert.equal(desk.isAuthorized('owner-42'), true);
    assert.equal(desk.isAuthorized('other-99'), false);

    assert.match(desk.handleSlashCommand('build', 'engine', 'codex'), /codex/);
    assert.match(desk.handleSlashCommand('build', 'tier', 'think'), /think/);
    const out = await desk.handlePrompt('build', 'Run regression tests');
    assert.match(out.reply, /codex\/think/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('burst coalescer merges rapid consecutive messages within the window', async () => {
  const merged = await new Promise((resolve) => {
    const c = new BurstCoalescer(25, (_ch, text) => resolve(text));
    c.push('chan-1', 'part one');
    c.push('chan-1', 'part two');
    c.push('chan-1', 'part three');
  });
  assert.equal(merged, 'part one\npart two\npart three');
});

test('offline --selftest passes end to end', async () => {
  const ok = await runSelfTest();
  assert.equal(ok, true);
});
