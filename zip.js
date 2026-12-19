// ZIP の書き出しと読み込み。動画と音はもう縮んでいるので、縮めずに入れる。中身は少しずつ読み、全部を一度にメモリへ載せない
const TABLE = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
async function crc32(blob) {
  let c = 0xffffffff;
  for (let at = 0; at < blob.size; at += 4194304) for (const v of new Uint8Array(await blob.slice(at, at + 4194304).arrayBuffer())) c = TABLE[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const bytes = (...f) => { // [値, バイト数] を並べる
  const d = new DataView(new ArrayBuffer(f.reduce((a, [, n]) => a + n, 0)));
  let at = 0;
  for (const [v, n] of f) { if (n === 4) d.setUint32(at, v, true); else d.setUint16(at, v, true); at += n; }
  return d.buffer;
};

// files: [{ name, blob }]
export async function makeZip(files, onProg) {
  if (files.reduce((a, f) => a + f.blob.size, 0) > 4e9) throw new Error('動画・音が合わせて 4GB を超えるので、1つの zip にできません。');
  const body = [], dir = [], d = new Date();
  const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
  let at = 0, size = 0, k = 0;
  for (const { name, blob } of files) {
    const n = new TextEncoder().encode(name), head = [[0x800, 2], [0, 2], [time, 2], [date, 2], [await crc32(blob), 4], [blob.size, 4], [blob.size, 4], [n.length, 2], [0, 2]];
    body.push(bytes([0x04034b50, 4], [20, 2], ...head), n, blob);
    dir.push(bytes([0x02014b50, 4], [20, 2], [20, 2], ...head, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), n);
    at += 30 + n.length + blob.size; size += 46 + n.length;
    onProg?.(++k / files.length);
  }
  return new Blob([...body, ...dir, bytes([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2])], { type: 'application/zip' });
}

export const isZip = async file => (await file.slice(0, 4).text()) === 'PK\x03\x04';

// 中身の一覧 → [{ name, read(): Promise<Blob> }]。フォルダと、Mac が足す隠しファイルは飛ばす
export async function readZip(file) {
  const broken = new Error('zip が壊れているか、途中までしか届いていません。');
  const from = Math.max(0, file.size - 65557), tail = new DataView(await file.slice(from).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw broken;
  const count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), start = tail.getUint32(e + 16, true);
  if (start + size > file.size) throw broken;
  const d = new DataView(await file.slice(start, start + size).arrayBuffer()), out = [];
  for (let at = 0, k = 0; k < count; k++) {
    if (at + 46 > d.byteLength || d.getUint32(at, true) !== 0x02014b50) throw broken;
    const how = d.getUint16(at + 10, true), len = d.getUint32(at + 20, true), nl = d.getUint16(at + 28, true), off = d.getUint32(at + 42, true);
    const raw = new Uint8Array(d.buffer, at + 46, nl);
    let name;
    try { name = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch (_) { name = new TextDecoder('shift_jis').decode(raw); } // Windows で作ったもの
    at += 46 + nl + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
    if (name.endsWith('/') || /(^|\/)(__MACOSX\/|\.)/.test(name)) continue;
    out.push({
      name,
      async read() {
        const h = new DataView(await file.slice(off, off + 30).arrayBuffer());
        if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw broken;
        const s = off + 30 + h.getUint16(26, true) + h.getUint16(28, true), body = file.slice(s, s + len);
        if (body.size !== len) throw broken;
        if (how === 0) return body;
        if (how === 8) return new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
        throw new Error('この zip は、読み込めない縮め方で作られています。');
      },
    });
  }
  return out;
}
