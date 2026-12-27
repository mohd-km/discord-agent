'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  loadChannelRegistry,
  listChannels,
  normalizeInbound,
  formatOutbound,
  ApprovalClearingBus,
} = require('../src/io-channels.cjs');

const REGISTRY_PATH = path.join(__dirname, '..', 'channels.example.json');

test('loads unified io-channels-v1 registry and filters by status and direction', () => {
  const reg = loadChannelRegistry(REGISTRY_PATH);
  assert.equal(reg.schema, 'io-channels-v1');

  const all = listChannels(reg);
  assert.equal(all.total, 5);

  const active = listChannels(reg, { status: 'active', enabledOnly: true });
  assert.deepEqual(active.channels.map((c) => c.id).sort(), ['discord', 'email_intake', 'web_app']);

  const inboundOnly = listChannels(reg, { direction: 'inbound' });
  assert.deepEqual(inboundOnly.channels.map((c) => c.id), ['email_intake']);
});

test('fails closed for unknown, disabled, and retired channels while resolving aliases', () => {
  const reg = loadChannelRegistry(REGISTRY_PATH);

  const unknown = normalizeInbound(reg, 'nonexistent', { text: 'hello' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'UNKNOWN_CHANNEL');

  const disabled = normalizeInbound(reg, 'messaging_channel', { is_owner: true, text: 'hello' });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.error.code, 'CHANNEL_DISABLED');

  const retired = normalizeInbound(reg, 'legacy_bot', { is_owner: true, text: 'hello' });
  assert.equal(retired.ok, false);
  assert.equal(retired.error.code, 'CHANNEL_RETIRED');
  assert.equal(retired.shim_to, 'discord');

  const owner = normalizeInbound(reg, 'discord', { subchannel: 'ops', sender_id: 'owner-1', text: 'status' }, { ownerId: 'owner-1' });
  assert.equal(owner.ok, true);
  assert.equal(owner.subchannel, 'operations');
  assert.equal(owner.verification.trusted_for_execution, true);

  const stranger = normalizeInbound(reg, 'discord', { subchannel: 'general', sender_id: 'guest-9', text: 'run deploy' }, { ownerId: 'owner-1' });
  assert.equal(stranger.ok, true);
  assert.equal(stranger.verification.trusted_for_execution, false);
});

test('formats outbound text per channel limits, emoji policy, and rounding rules', () => {
  const reg = loadChannelRegistry(REGISTRY_PATH);
  const fmt = formatOutbound(reg, 'discord', { text: 'Build ready ✅ Pass rate 98.6%.' });
  assert.equal(fmt.ok, true);
  assert.doesNotMatch(fmt.formatted, /✅/);
  assert.match(fmt.formatted, /99%/);
  assert.ok(fmt.warnings.includes('emojis_stripped'));

  const longText = Array.from({ length: 120 }, (_, i) => `Line ${i} with enough words to wrap safely.`).join('\n');
  const chunked = formatOutbound(reg, 'discord', { text: longText });
  assert.ok(chunked.chunk_count >= 2);
  assert.ok(chunked.chunks.every((c) => c.length <= 2000));
});

test('clears pending Discord approval cards at zero tokens when settled on another surface', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-io-clear-'));
  try {
    const reg = loadChannelRegistry(REGISTRY_PATH);
    const ledgerPath = path.join(tmpDir, 'waiting-refs.json');
    const approvalsDir = path.join(tmpDir, 'approvals');
    fs.mkdirSync(approvalsDir, { recursive: true });

    const bus = new ApprovalClearingBus({ registry: reg, ledgerPath, approvalsDir });
    const itemId = 'card_42';
    const sidecarPath = path.join(approvalsDir, `${itemId}.json.discord`);
    fs.writeFileSync(sidecarPath, JSON.stringify({ channel_id: '100', message_id: '200' }), 'utf8');

    bus.registerPendingCard({
      itemId,
      channel: 'discord',
      taskId: 'task-42',
      ref: { channel_id: '100', message_id: '200' },
    });
    bus.registerPendingCard({
      itemId,
      channel: 'web_app',
      taskId: 'task-42',
      ref: { card_id: 'w-42' },
    });

    // Dry run verifies plan without deleting the sidecar or calling delete hook
    let deletedCalls = [];
    const dryReceipt = await bus.clearPendingCard({
      itemId,
      sourceChannel: 'web_app',
      decision: 'approved',
      dryRun: true,
      onDeleteCard: async (payload) => { deletedCalls.push(payload); return { ok: true }; },
    });
    assert.equal(dryReceipt.ok, true);
    assert.equal(dryReceipt.tokens_used, 0);
    assert.equal(deletedCalls.length, 0);
    assert.equal(fs.existsSync(sidecarPath), true);
    assert.equal(dryReceipt.cleared.find((c) => c.channel === 'discord').action, 'dry_run_deleted');
    assert.equal(dryReceipt.skipped.find((s) => s.channel === 'web_app').reason, 'source_channel');
    assert.equal(dryReceipt.skipped.find((s) => s.channel === 'legacy_bot').reason, 'channel_retired');

    // Live clear deletes Discord card once and removes sidecar file
    const liveReceipt = await bus.clearPendingCard({
      itemId,
      sourceChannel: 'web_app',
      decision: 'approved',
      dryRun: false,
      onDeleteCard: async (payload) => { deletedCalls.push(payload); return { ok: true }; },
    });
    assert.equal(liveReceipt.ok, true);
    assert.equal(liveReceipt.tokens_used, 0);
    assert.equal(deletedCalls.length, 1);
    assert.equal(deletedCalls[0].channel_id, '100');
    assert.equal(deletedCalls[0].message_id, '200');
    assert.equal(fs.existsSync(sidecarPath), false);
    assert.equal(bus.readLedger().items[itemId].status, 'settled');
    assert.equal(bus.readLedger().items[itemId].settled_via, 'web_app');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
