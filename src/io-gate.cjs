'use strict';

const { formatOutbound, ApprovalClearingBus } = require('./io-channels.cjs');
const { parseListCommand } = require('./tasks-sync.cjs');

/**
 * io_register_waiting: record a pending approval card so it can be cleared later.
 * io_clear_waiting: settle it from any surface and clear stale cards elsewhere. Zero model calls.
 */
function ioRegisterWaiting(bus, args) {
  if (!(bus instanceof ApprovalClearingBus)) throw new Error('ioRegisterWaiting needs an ApprovalClearingBus');
  return bus.registerPendingCard(args);
}

function ioClearWaiting(bus, args) {
  if (!(bus instanceof ApprovalClearingBus)) throw new Error('ioClearWaiting needs an ApprovalClearingBus');
  return bus.clearPendingCard(args);
}

/**
 * Unified send gate. Every outbound message passes one checkpoint:
 * unknown, disabled and retired channels fail closed; formatting rules apply;
 * identical messages inside the dedupe window are dropped; chunks go out in order.
 * `adapters` maps a channel id to async ({ chunk, subchannel, channel }) => void.
 */
function createSendGate({ registry, adapters = {}, dedupeMs = 30000, now = () => Date.now() } = {}) {
  if (!registry || registry.schema !== 'io-channels-v1') throw new Error('createSendGate needs an io-channels-v1 registry');
  const recent = new Map();
  return {
    async send(channelId, payload) {
      const def = registry.channels?.[channelId];
      if (!def) return { ok: false, blocked: 'unknown_channel', channel: channelId, tokens_used: 0 };
      if (def.status === 'retired') return { ok: false, blocked: 'channel_retired', channel: channelId, shim_to: def.shim_to || null, tokens_used: 0 };
      if (!def.enabled) return { ok: false, blocked: 'channel_disabled', channel: channelId, tokens_used: 0 };
      if (def.capabilities?.outbound_text === false) return { ok: false, blocked: 'no_outbound', channel: channelId, tokens_used: 0 };
      const adapter = adapters[channelId];
      if (typeof adapter !== 'function') return { ok: false, blocked: 'no_adapter', channel: channelId, tokens_used: 0 };

      const out = formatOutbound(registry, channelId, payload);
      if (!out.ok) return { ok: false, blocked: 'format_failed', channel: channelId, tokens_used: 0 };
      if (!out.formatted.trim()) return { ok: false, blocked: 'empty', channel: channelId, tokens_used: 0 };

      const key = `${channelId}:${out.subchannel}:${out.formatted}`;
      const t = now();
      for (const [k, at] of recent) if (t - at > dedupeMs) recent.delete(k);
      if (recent.has(key)) return { ok: false, blocked: 'duplicate', channel: channelId, tokens_used: 0 };
      recent.set(key, t);

      for (const chunk of out.chunks) await adapter({ chunk, subchannel: out.subchannel, channel: channelId });
      return { ok: true, channel: channelId, subchannel: out.subchannel, chunks_sent: out.chunk_count, warnings: out.warnings, tokens_used: 0 };
    },
  };
}

/**
 * Zero-token typed action short-circuit.
 * Resolves messages that are already a command (list entries, registered verbs such as `do: ping now`) before any model call.
 * Returns { handled: false } when the text needs a model, so the normal runner takes over.
 */
function createActionShortCircuit({ board = null, actions = {} } = {}) {
  return {
    async resolve(text, ctx = {}) {
      const raw = String(text || '').trim();
      if (!raw) return { handled: false };
      const entry = board ? parseListCommand(raw) : null;
      if (entry) {
        const item = board.add(entry.list, entry.text, { project: entry.project });
        return { handled: true, kind: 'list_entry', list: entry.list, item, reply: `Added to ${entry.list}: ${item.text}`, tokens_used: 0 };
      }
      const m = /^do\s*:\s*([a-z][a-z0-9_-]{0,31})(?:\s+([\s\S]*))?$/i.exec(raw);
      if (m && typeof actions[m[1].toLowerCase()] === 'function') {
        const verb = m[1].toLowerCase();
        const result = await actions[verb](m[2] || '', ctx);
        return { handled: true, kind: 'action', verb, reply: String(result ?? 'Done.'), tokens_used: 0 };
      }
      return { handled: false };
    },
  };
}

module.exports = { ioRegisterWaiting, ioClearWaiting, createSendGate, createActionShortCircuit };
