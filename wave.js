// 音の波形。iPad のメモリーを使いすぎないように、粗くして読み、長すぎる曲は作らない
import { getWaves, putWaves } from './db.js';

const N = 800;                 // 横に並べる本数。覚えておくのもこの 800 バイトだけ
const RATE = 8000;             // 広げるときの細かさ（ふつうの音の約 1/6）
const MAX_SEC = 15 * 60, MAX_BYTES = 40 * 1024 * 1024; // これを超える MP3・M4A は作らない（15分で約 60〜120MB）
const PIECE = 64 * 1024;       // WAV を一度に読む大きさ
const KEEP = 100;              // 覚えておく曲の数

// 大きさ（0〜1 くらい）の並びを、いちばん大きいところが 255 になるように直す
function pack(v) {
  let top = 0;
  for (const x of v) if (x > top) top = x;
  return Uint8Array.from(v, x => (top > 0.0005 ? Math.round(x / top * 255) : 0));
}
const level = (sum, n, peak) => (n ? Math.sqrt(Math.sqrt(sum / n) * peak) : 0); // 平均と山の間。どちらかだけだと、曲の流れか短い音が見えなくなる

// WAV は少しずつ読む。長くてもメモリーを使わない。読めない形なら null
async function fromWav(blob, alive) {
  const at = async (p, n) => new DataView(await blob.slice(p, p + n).arrayBuffer());
  const tag = (d, p) => String.fromCharCode(d.getUint8(p), d.getUint8(p + 1), d.getUint8(p + 2), d.getUint8(p + 3));
  if (blob.size < 44) return null;
  const h = await at(0, 12);
  if (tag(h, 0) !== 'RIFF' || tag(h, 8) !== 'WAVE') return null;
  let p = 12, f = null, data = null;
  for (let k = 0; k < 60 && p + 8 <= blob.size && !data; k++) {
    const c = await at(p, 8), name = tag(c, 0), size = c.getUint32(4, true);
    if (name === 'fmt ') {
      const d = await at(p + 8, Math.min(size, 40));
      if (d.byteLength < 16) return null;
      let kind = d.getUint16(0, true);
      if (kind === 0xFFFE && d.byteLength >= 26) kind = d.getUint16(24, true);
      f = { kind, ch: d.getUint16(2, true), block: d.getUint16(12, true), bits: d.getUint16(14, true) };
    } else if (name === 'data') data = { p: p + 8, n: Math.min(size, blob.size - p - 8) };
    p += 8 + size + (size & 1);
  }
  if (!f || !data || !f.ch || f.block !== f.ch * f.bits / 8) return null;
  const read = f.kind === 1 && f.bits === 16 ? (d, o) => d.getInt16(o, true) / 32768
    : f.kind === 1 && f.bits === 24 ? (d, o) => (d.getUint16(o, true) + d.getInt8(o + 2) * 65536) / 8388608
      : f.kind === 1 && f.bits === 32 ? (d, o) => d.getInt32(o, true) / 2147483648
        : f.kind === 3 && f.bits === 32 ? (d, o) => d.getFloat32(o, true) : null;
  if (!read) return null;
  const frames = Math.floor(data.n / f.block), out = new Float32Array(N), each = f.bits / 8;
  if (!frames) return null;
  const most = Math.floor(PIECE / f.block);
  for (let i = 0; i < N; i++) {
    if (!alive()) return undefined;
    const a = Math.floor(i * frames / N), n = Math.min(most, Math.max(1, Math.floor((i + 1) * frames / N) - a)), d = await at(data.p + a * f.block, n * f.block);
    let sum = 0, peak = 0, m = 0;
    for (let o = 0; o + f.block <= d.byteLength; o += f.block) for (let c = 0; c < f.ch; c++) { const v = Math.abs(read(d, o + c * each)) || 0; sum += v * v; if (v > peak) peak = v; m++; }
    out[i] = level(sum, m, peak);
  }
  return pack(out);
}

// MP3・M4A など。粗い細かさで一度に広げて、すぐ手放す
async function fromOther(blob) {
  const C = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const buf = await new C(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());
  const len = buf.length, out = new Float32Array(N), sums = new Float64Array(N), peaks = new Float32Array(N);
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < N; i++) for (let k = Math.floor(i * len / N), e = Math.floor((i + 1) * len / N); k < e; k++) { const v = Math.abs(d[k]); sums[i] += v * v / Math.min(2, buf.numberOfChannels); if (v > peaks[i]) peaks[i] = v; }
  }
  for (let i = 0; i < N; i++) out[i] = level(sums[i], Math.max(1, len / N), peaks[i]);
  return pack(out);
}

async function remember(k, e) {
  const l = (await getWaves()).filter(w => w.k !== k);
  l.push({ k, ...e });
  await putWaves(l.slice(-KEEP));
}

let line = Promise.resolve(); // 一度に作るのは1曲だけ
// 波形（Uint8Array）を返す。長すぎれば 'long'、作れなければ null、途中で窓が閉じたら undefined
export function getWave(blob, name, sec, alive) {
  const run = async () => {
    if (!alive()) return undefined;
    const k = `${name}|${blob.size}`, had = (await getWaves()).find(w => w.k === k);
    if (had?.v) return had.v;
    if ((had?.n || 0) >= 2) return null; // 作っている間に2回アプリが落ちたか、作れなかった曲。もう試さない
    let v = await fromWav(blob, alive);
    if (v === undefined) return undefined;
    if (!v) {
      if (!(sec > 0) || sec > MAX_SEC || blob.size > MAX_BYTES) return 'long';
      await remember(k, { n: (had?.n || 0) + 1 }); // 先に印を付ける。無事に終われば波形に置きかわる
      if (!alive()) { await remember(k, { n: had?.n || 0 }); return undefined; }
      try { v = await fromOther(blob); } catch (e) { await remember(k, { n: 9 }); return null; }
    }
    await remember(k, { v });
    return v;
  };
  const p = line.then(run).catch(() => null);
  line = p.catch(() => {});
  return p;
}

// 波形の欄。o: { time(), dur(), item(), seek(t) }。draw() で描き直し、load(blob, name, sec) で波形を入れる
export function waveBox(o) {
  const el = document.createElement('div'), cv = document.createElement('canvas'), head = document.createElement('i'), note = document.createElement('span');
  el.className = 'wave'; el.setAttribute('aria-hidden', 'true'); note.textContent = '波形を作っています…';
  el.append(cv, head, note);
  let v = null, was = '', id = null;
  const paint = () => {
    const w = el.clientWidth, h = el.clientHeight, s = Math.min(2, window.devicePixelRatio || 1), d = o.dur(), { ta = 0, tb, mk = [] } = o.item();
    if (!v || !w || !h || !d) return;
    const key = JSON.stringify([w, h, d, ta, tb, mk.map(m => m.t)]);
    if (key === was) return;
    was = key;
    cv.width = w * s; cv.height = h * s;
    const g = cv.getContext('2d'), top = 13, mid = top + (h - top) / 2, half = (h - top) / 2 - 1, n = Math.floor(w / 3), end = tb ?? d;
    g.scale(s, s);
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let k = Math.floor(i * v.length / n); k < Math.max(Math.floor(i * v.length / n) + 1, Math.floor((i + 1) * v.length / n)); k++) if (v[k] > m) m = v[k];
      const t = (i + 0.5) / n * d, y = Math.max(0.75, m / 255 * half);
      g.fillStyle = t >= ta && t <= end ? '#6ea6ff' : '#454e60';
      g.fillRect(i * w / n, mid - y, 2, y * 2);
    }
    g.font = '600 10px sans-serif'; g.textAlign = 'center';
    let last = -99;
    for (const [i, m] of mk.map((m, i) => [i, m]).sort((a, b) => a[1].t - b[1].t)) {
      const x = Math.min(w - 1, m.t / d * w), c = Math.max(7, Math.min(w - 7, x));
      g.fillStyle = '#ffd60a'; g.fillRect(x - 0.5, top - 1, 1.5, h - top + 1);
      if (c - last >= 14) { g.fillText(String(i + 1), c, 10); last = c; } // 近すぎるときは、線だけにする
    }
  };
  const to = e => { const r = el.getBoundingClientRect(); o.seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * o.dur()); };
  el.onpointerdown = e => { if (e.button || id !== null || !v || !o.dur()) return; e.preventDefault(); id = e.pointerId; try { el.setPointerCapture(id); } catch (_) { /* 無視 */ } to(e); };
  el.onpointermove = e => { if (e.pointerId === id) to(e); };
  el.onpointerup = el.onpointercancel = e => { if (e.pointerId === id) id = null; };
  el.addEventListener('touchstart', e => { if (v) e.preventDefault(); }, { passive: false });
  const draw = () => { head.style.left = `${o.dur() ? Math.min(1, o.time() / o.dur()) * 100 : 0}%`; paint(); };
  new ResizeObserver(draw).observe(el);
  return {
    el, draw,
    async load(blob, name, sec) {
      const r = await getWave(blob, name, sec, () => el.isConnected);
      if (r === undefined) return;
      if (r instanceof Uint8Array) { v = r; el.classList.add('ready'); draw(); } else { note.textContent = r === 'long' ? '長い曲なので、波形は出しません' : 'この曲の波形は作れませんでした'; el.classList.add('none'); }
    },
  };
}
