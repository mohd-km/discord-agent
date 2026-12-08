'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Local JSONL thread store: keeps each department's conversation history isolated on disk.
 */
class ThreadStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  fileFor(channelKey) {
    const safe = String(channelKey || 'orchestrator').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();
    return path.join(this.dataDir, `${safe}.jsonl`);
  }

  append(channelKey, entry) {
    const row = {
      ts: new Date().toISOString(),
      channel: channelKey,
      ...entry,
    };
    fs.appendFileSync(this.fileFor(channelKey), `${JSON.stringify(row)}\n`, 'utf8');
    return row;
  }

  recent(channelKey, limit = 12) {
    const file = this.fileFor(channelKey);
    if (!fs.existsSync(file)) return [];
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    return lines.slice(-limit).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  }
}

module.exports = { ThreadStore };
