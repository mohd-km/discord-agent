'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EMOJI_RX = /[\p{Extended_Pictographic}\uFE0F]/gu;

function loadChannelRegistry(filePath) {
  const resolved = path.resolve(filePath || path.join(__dirname, '..', 'channels.example.json'));
  const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  if (parsed.schema !== 'io-channels-v1') {
    throw new Error(`Unsupported channel registry schema: ${parsed.schema}`);
  }
  if (!parsed.channels || typeof parsed.channels !== 'object') {
    throw new Error('Invalid channel registry: missing channels map');
  }
  return parsed;
}

function listChannels(registry, filters = {}) {
  const statusFilter = filters.status ? String(filters.status).trim().toLowerCase() : '';
  const directionFilter = filters.direction ? String(filters.direction).trim().toLowerCase() : '';
  const enabledOnly = Boolean(filters.enabledOnly);

  let items = Object.entries(registry.channels || {}).map(([id, def]) => ({
    ...def,
    id: def.id || id,
  }));
  if (statusFilter && statusFilter !== 'all') {
    items = items.filter((c) => String(c.status || '').toLowerCase() === statusFilter);
  }
  if (directionFilter && directionFilter !== 'all') {
    items = items.filter((c) => String(c.direction || '').toLowerCase() === directionFilter);
  }
  if (enabledOnly) {
    items = items.filter((c) => Boolean(c.enabled));
  }
  return {
    schema: registry.schema,
    version: registry.version,
    total: items.length,
    channels: items,
  };
}

function resolveSubchannel(channelDef, rawSub) {
  const cleaned = String(rawSub || '').trim().replace(/^#/, '').toLowerCase();
  const fallback = channelDef.routing?.default_reply_subchannel || 'general';
  if (!cleaned) return fallback;
  const aliases = channelDef.routing?.aliases || {};
  if (Object.hasOwn(aliases, cleaned)) return String(aliases[cleaned]).toLowerCase();
  return cleaned;
}

function normalizeInbound(registry, channelId, rawEvent = {}, opts = {}) {
  const id = String(channelId || '').trim();
  const def = registry.channels?.[id];
  if (!def) {
    return {
      ok: false,
      schema: 'io-inbound-v1',
      channel: id,
      error: { code: 'UNKNOWN_CHANNEL', message: `Unknown channel '${id}'` },
    };
  }
  if (def.status === 'retired') {
    return {
      ok: false,
      schema: 'io-inbound-v1',
      channel: id,
      status: 'retired',
      shim_to: def.shim_to || null,
      error: {
        code: 'CHANNEL_RETIRED',
        message: `Channel '${id}' is retired; use '${def.shim_to || 'discord'}'`,
      },
    };
  }
  if ((!def.enabled || def.status !== 'active') && !opts.allowDisabled) {
    return {
      ok: false,
      schema: 'io-inbound-v1',
      channel: id,
      status: def.status || 'disabled',
      error: {
        code: 'CHANNEL_DISABLED',
        message: `Channel '${id}' is ${def.status || 'disabled'}`,
      },
    };
  }

  const senderId = String(rawEvent.sender_id || rawEvent.author_id || '').trim();
  const ownerId = String(opts.ownerId || '').trim();
  const isOwner = Boolean(
    rawEvent.is_owner === true
      || (ownerId && senderId && senderId === ownerId)
      || (def.verification?.method === 'dmarc_sender' && rawEvent.dmarc_pass === true && rawEvent.is_trusted_sender === true)
  );

  const subchannel = resolveSubchannel(def, rawEvent.subchannel || rawEvent.channel_name);
  return {
    ok: true,
    schema: 'io-inbound-v1',
    channel: id,
    subchannel,
    text: String(rawEvent.text || '').trim(),
    sender: {
      id: senderId,
      is_owner: isOwner,
    },
    verification: {
      level: isOwner ? 'verified_owner' : 'unverified',
      method: def.verification?.method || 'none',
      trusted_for_execution: Boolean(def.enabled && def.status === 'active' && isOwner),
    },
    reply_channel: def.routing?.default_reply_channel || id,
    reply_subchannel: subchannel,
  };
}

function chunkText(text, maxLength) {
  const limit = Math.max(100, Number(maxLength) || 2000);
  if (text.length <= limit) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < Math.floor(limit * 0.4)) cut = rest.lastIndexOf(' ', limit);
    if (cut < Math.floor(limit * 0.4)) cut = limit;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function formatOutbound(registry, channelId, payload = {}) {
  const id = String(channelId || '').trim();
  const def = registry.channels?.[id];
  if (!def) {
    return {
      ok: false,
      schema: 'io-outbound-v1',
      channel: id,
      error: { code: 'UNKNOWN_CHANNEL', message: `Unknown channel '${id}'` },
    };
  }
  const obj = typeof payload === 'string' ? { text: payload } : { ...(payload || {}) };
  const warnings = [];
  let text = String(obj.text || '');

  if (def.formatting?.allow_emojis === false && EMOJI_RX.test(text)) {
    text = text.replace(EMOJI_RX, '').replace(/[ \t]{2,}/g, ' ').trim();
    warnings.push('emojis_stripped');
  }
  if (def.formatting?.round_decimals && !obj.preservePrecision) {
    text = text.replace(/\b(\d+\.\d+)%/g, (_, num) => `${Math.round(Number(num))}%`);
  }

  const maxLength = def.formatting?.max_length || 2000;
  const chunks = chunkText(text, maxLength);
  const subchannel = resolveSubchannel(def, obj.subchannel);
  return {
    ok: true,
    schema: 'io-outbound-v1',
    channel: id,
    subchannel,
    formatted: text,
    chunks,
    chunk_count: chunks.length,
    warnings,
    ...(def.status === 'retired' && def.shim_to ? { shim_to: def.shim_to } : {}),
  };
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * Zero-token cross-channel approval card clearing bus.
 * Tracks pending approval cards across surfaces (for example Discord + a web app)
 * and removes stale Discord cards once the owner acts from another surface,
 * with zero model calls.
 */
class ApprovalClearingBus {
  constructor({ registry, ledgerPath = null, approvalsDir = null } = {}) {
    if (!registry || registry.schema !== 'io-channels-v1') {
      throw new Error('ApprovalClearingBus requires a valid io-channels-v1 registry');
    }
    this.registry = registry;
    this.ledgerPath = ledgerPath ? path.resolve(ledgerPath) : null;
    this.approvalsDir = approvalsDir ? path.resolve(approvalsDir) : null;
    this._memory = { schema: 'io-waiting-refs-v1', items: {} };
  }

  readLedger() {
    if (!this.ledgerPath) return this._memory;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.ledgerPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
        return parsed;
      }
    } catch {}
    return { schema: 'io-waiting-refs-v1', items: {} };
  }

  saveLedger(ledger) {
    if (!this.ledgerPath) {
      this._memory = ledger;
      return;
    }
    writeJsonAtomic(this.ledgerPath, ledger);
  }

  registerPendingCard({ itemId, channel, taskId = null, ref = {} }) {
    const id = String(itemId || '').trim();
    const ch = String(channel || '').trim();
    if (!id) throw new Error('registerPendingCard requires itemId');
    if (!ch) throw new Error('registerPendingCard requires channel');

    const ledger = this.readLedger();
    const now = new Date().toISOString();
    const entry = ledger.items[id] || {
      item_id: id,
      task_id: taskId,
      status: 'pending',
      created_at: now,
      updated_at: now,
      settled_at: null,
      settled_via: null,
      decision: null,
      surfaces: {},
    };
    if (taskId && !entry.task_id) entry.task_id = String(taskId);
    entry.updated_at = now;
    if (!Array.isArray(entry.surfaces[ch])) entry.surfaces[ch] = [];
    entry.surfaces[ch].push({ ...ref, registered_at: now });
    ledger.items[id] = entry;
    this.saveLedger(ledger);
    return { ok: true, item_id: id, channel: ch, surface_count: entry.surfaces[ch].length };
  }

  async clearPendingCard({
    itemId,
    sourceChannel,
    decision = 'settled',
    dryRun = false,
    onDeleteCard = null,
  }) {
    const id = String(itemId || '').trim();
    const source = String(sourceChannel || '').trim();
    if (!id) throw new Error('clearPendingCard requires itemId');

    const ledger = this.readLedger();
    const now = new Date().toISOString();
    const item = ledger.items[id] || {
      item_id: id,
      task_id: null,
      status: 'pending',
      created_at: now,
      surfaces: {},
    };
    item.status = 'settled';
    item.updated_at = now;
    item.settled_at = now;
    item.settled_via = source || 'unknown';
    item.decision = String(decision);
    ledger.items[id] = item;
    this.saveLedger(ledger);

    const cleared = [];
    const skipped = [];
    const failed = [];

    for (const [channelId, def] of Object.entries(this.registry.channels || {})) {
      if (channelId === source) {
        skipped.push({ channel: channelId, action: 'skipped', reason: 'source_channel' });
        continue;
      }
      if (!def.capabilities?.supports_card_clear) {
        skipped.push({ channel: channelId, action: 'skipped', reason: 'unsupported' });
        continue;
      }
      if (def.status === 'retired' || !def.enabled) {
        skipped.push({
          channel: channelId,
          action: 'skipped',
          reason: def.status === 'retired' ? 'channel_retired' : 'channel_disabled',
        });
        continue;
      }

      const targets = [];
      const seen = new Set();
      const addTarget = (targetChannelId, messageId, origin) => {
        const cid = String(targetChannelId || '').trim();
        const mid = String(messageId || '').trim();
        if (!cid || !mid) return;
        const key = `${cid}:${mid}`;
        if (seen.has(key)) return;
        seen.add(key);
        targets.push({ channel_id: cid, message_id: mid, origin });
      };

      const refs = Array.isArray(item.surfaces?.[channelId]) ? item.surfaces[channelId] : [];
      for (const r of refs) {
        addTarget(r.channel_id || r.channelId || r.subchannel, r.message_id || r.messageId || r.id, 'ledger');
      }

      let sidecarPath = null;
      let sidecarFound = false;
      if (this.approvalsDir && /^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        sidecarPath = path.join(this.approvalsDir, `${id}.json.${channelId}`);
        if (fs.existsSync(sidecarPath)) {
          sidecarFound = true;
          try {
            const card = JSON.parse(fs.readFileSync(sidecarPath, 'utf8'));
            addTarget(card.channel_id || card.channelId, card.message_id || card.messageId || card.id, 'sidecar');
          } catch {}
        }
      }

      if (targets.length === 0 && !sidecarFound) {
        skipped.push({ channel: channelId, action: 'noop', reason: 'no_pending_card' });
        continue;
      }

      if (dryRun) {
        cleared.push({
          channel: channelId,
          action: 'dry_run_deleted',
          cleared_count: targets.length,
          targets,
          sidecar_found: sidecarFound,
          sidecar_deleted: false,
          tokens_used: 0,
        });
        continue;
      }

      let deletedCount = 0;
      const errors = [];
      for (const t of targets) {
        if (typeof onDeleteCard === 'function') {
          try {
            const res = await onDeleteCard({ channel: channelId, ...t, itemId: id, decision });
            if (res && res.ok === false) errors.push(res.error || 'delete_failed');
            else deletedCount++;
          } catch (err) {
            errors.push(err.message || String(err));
          }
        } else {
          deletedCount++;
        }
      }

      let sidecarDeleted = false;
      if (sidecarPath && sidecarFound && errors.length === 0) {
        try {
          fs.unlinkSync(sidecarPath);
          sidecarDeleted = true;
        } catch {}
      }

      const record = {
        channel: channelId,
        action: errors.length === 0 ? 'deleted' : (deletedCount > 0 ? 'partial' : 'failed'),
        cleared_count: deletedCount,
        targets,
        sidecar_found: sidecarFound,
        sidecar_deleted: sidecarDeleted,
        tokens_used: 0,
        ...(errors.length ? { errors } : {}),
      };
      if (errors.length === 0) cleared.push(record);
      else failed.push(record);
    }

    return {
      ok: failed.length === 0,
      schema: 'io-clear-receipt-v1',
      item_id: id,
      source_channel: source,
      decision: String(decision),
      dry_run: Boolean(dryRun),
      tokens_used: 0,
      cleared,
      skipped,
      failed,
    };
  }
}

module.exports = {
  loadChannelRegistry,
  listChannels,
  resolveSubchannel,
  normalizeInbound,
  formatOutbound,
  ApprovalClearingBus,
};
