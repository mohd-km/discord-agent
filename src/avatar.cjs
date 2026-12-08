'use strict';

const zlib = require('zlib');

/**
 * Pure-Node PNG geometric avatar generator (zero native image dependencies).
 * Generates 128x128 RGBA PNG buffers with solid brand tile + crisp white geometric strokes.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function hexToRgb(hex) {
  const clean = String(hex || '#111111').replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function iconHit(kind, sx, sy) {
  const w = 2.6;
  if (kind === 'research') {
    return distToSeg(sx, sy, 18, 16, 18, 48) <= w
      || distToSeg(sx, sy, 18, 16, 46, 16) <= w
      || distToSeg(sx, sy, 46, 16, 46, 48) <= w
      || distToSeg(sx, sy, 18, 48, 46, 48) <= w
      || distToSeg(sx, sy, 26, 26, 38, 26) <= w
      || distToSeg(sx, sy, 26, 34, 38, 34) <= w;
  }
  if (kind === 'build') {
    return distToSeg(sx, sy, 16, 24, 32, 16) <= w
      || distToSeg(sx, sy, 32, 16, 48, 24) <= w
      || distToSeg(sx, sy, 16, 24, 32, 32) <= w
      || distToSeg(sx, sy, 32, 32, 48, 24) <= w
      || distToSeg(sx, sy, 16, 34, 32, 42) <= w
      || distToSeg(sx, sy, 32, 42, 48, 34) <= w
      || distToSeg(sx, sy, 16, 42, 32, 50) <= w
      || distToSeg(sx, sy, 32, 50, 48, 42) <= w;
  }
  if (kind === 'network') {
    return distToSeg(sx, sy, 20, 44, 44, 20) <= w
      || distToSeg(sx, sy, 28, 20, 44, 20) <= w
      || distToSeg(sx, sy, 44, 20, 44, 36) <= w;
  }
  if (kind === 'operations') {
    return distToSeg(sx, sy, 16, 22, 48, 22) <= w
      || distToSeg(sx, sy, 16, 32, 48, 32) <= w
      || distToSeg(sx, sy, 16, 42, 48, 42) <= w
      || Math.hypot(sx - 26, sy - 22) <= 4.5
      || Math.hypot(sx - 38, sy - 32) <= 4.5
      || Math.hypot(sx - 28, sy - 42) <= 4.5;
  }
  if (kind === 'health') {
    return distToSeg(sx, sy, 14, 32, 24, 32) <= w
      || distToSeg(sx, sy, 24, 32, 29, 20) <= w
      || distToSeg(sx, sy, 29, 20, 35, 44) <= w
      || distToSeg(sx, sy, 35, 44, 40, 32) <= w
      || distToSeg(sx, sy, 40, 32, 50, 32) <= w;
  }
  // orchestrator: clean diamond / hub
  return distToSeg(sx, sy, 32, 16, 48, 32) <= w
    || distToSeg(sx, sy, 48, 32, 32, 48) <= w
    || distToSeg(sx, sy, 32, 48, 16, 32) <= w
    || distToSeg(sx, sy, 16, 32, 32, 16) <= w;
}

function buildGeometricAvatarPng(kind, hexColor = '#111111', size = 128) {
  const [br, bg, bb] = hexToRgb(hexColor);
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter byte
    const sy = (y / size) * 64;
    for (let x = 0; x < size; x++) {
      const sx = (x / size) * 64;
      const hit = iconHit(kind, sx, sy);
      const px = rowStart + 1 + x * 4;
      raw[px] = hit ? 255 : br;
      raw[px + 1] = hit ? 255 : bg;
      raw[px + 2] = hit ? 255 : bb;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildGeometricAvatarDataUri(kind, hexColor = '#111111', size = 128) {
  const buf = buildGeometricAvatarPng(kind, hexColor, size);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

module.exports = { buildGeometricAvatarPng, buildGeometricAvatarDataUri };
