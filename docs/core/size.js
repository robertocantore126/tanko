// Width and height of an image from its first bytes. Returns null when more
// bytes are needed or the format is unknown.
export function imageSize(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (from, to) => String.fromCharCode(...b.subarray(from, to));
  if (b.length < 30) return null;
  if (b[0] === 0x89 && b[1] === 0x50) return [v.getUint32(16), v.getUint32(20)];
  if (text(0, 4) === 'GIF8') return [v.getUint16(6, true), v.getUint16(8, true)];
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') {
    const kind = text(12, 16);
    if (kind === 'VP8 ') return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff];
    if (kind === 'VP8L') {
      const n = v.getUint32(21, true);
      return [(n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1];
    }
    return [1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(26, true) >>> 8)];
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [v.getUint16(i + 7), v.getUint16(i + 5)];
      if (m === 0xff) { i++; continue; }
      i += (m >= 0xd0 && m <= 0xd9) || m === 1 ? 2 : 2 + v.getUint16(i + 2);
    }
    return null;
  }
  if (text(4, 8) === 'ftyp') {
    let best = null;
    for (let i = 8; i + 16 < b.length; i++) {
      if (b[i] === 0x69 && text(i, i + 4) === 'ispe') {
        const s = [v.getUint32(i + 8), v.getUint32(i + 12)];
        if (!best || s[0] * s[1] > best[0] * best[1]) best = s;
      }
    }
    return best;
  }
  const svg = /<svg[^>]*>/.exec(new TextDecoder().decode(b.subarray(0, 2000)))?.[0];
  const n = (a) => parseFloat(new RegExp(`\\s${a}="([\\d.]+)`).exec(svg)?.[1]);
  return svg && n('width') && n('height') ? [n('width'), n('height')] : null;
}
