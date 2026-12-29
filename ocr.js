// 手書き文字の読み取り。端末の中だけで動き、書いた内容はどこにも送らない
// 認識モデル: PaddleOCR PP-OCRv5 mobile（Apache-2.0）。初回だけ約30MBを読み込み、端末に残す
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const MODEL = 'https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/';
const STORE = 'daihon-ocr'; // sw.js でも、この名前の保存場所は消さない
let ready = null;

async function getFile(name, onProg) {
  const url = MODEL + name;
  let cache = null;
  try { cache = await caches.open(STORE); const r = await cache.match(url); if (r) return r.arrayBuffer(); } catch (e) { /* 使えない環境 */ }
  const r = await fetch(url);
  if (!r.ok) throw new Error('読み取り用のデータを読み込めませんでした（ネット接続を確認してください）');
  const total = +r.headers.get('content-length') || 0, parts = [], rd = r.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); got += value.length;
    if (total) onProg?.(Math.min(1, got / total));
  }
  const blob = new Blob(parts);
  try { await cache?.put(url, new Response(blob)); } catch (e) { /* 空きがないときは、次も読み込む */ }
  return blob.arrayBuffer();
}

export async function ocrSaved() {
  try { return !!(await (await caches.open(STORE)).match(MODEL + 'inference.onnx')); } catch (e) { return false; }
}

export function loadOcr(onProg) {
  ready ||= (async () => {
    const ort = await import(ORT + 'ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = ORT;
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = 'error';
    const yml = new TextDecoder().decode(await getFile('inference.yml'));
    const chars = [''];
    for (const line of yml.slice(yml.indexOf('character_dict:')).split('\n').slice(1)) {
      const m = /^ {2}- ?(.*)$/.exec(line.replace(/\r$/, ''));
      if (!m) break;
      let c = m[1];
      if (/^'.*'$/.test(c)) c = c.slice(1, -1).replace(/''/g, "'");
      else if (/^".*"$/.test(c)) { try { c = JSON.parse(c); } catch (e) { c = c.slice(1, -1); } }
      chars.push(c);
    }
    chars.push(' ');
    const ses = await ort.InferenceSession.create(await getFile('inference.onnx', onProg), { executionProviders: ['wasm'], logSeverityLevel: 3 });
    return { ort, ses, chars };
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

const box = p => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  return { x0, y0, x1, y1 };
};

// 線の集まりを行に分ける（上から下へ）。縦の範囲が重なるものと、濁点や「ー」のような小さなものは同じ行にまとめる
export function splitLines(strokes) {
  const lines = strokes.map(p => { const b = box(p); return { y0: b.y0, y1: b.y1, x0: b.x0, list: [{ p, x0: b.x0 }] }; });
  const hs = lines.map(l => l.y1 - l.y0).sort((a, b) => a - b), big = Math.max(hs[Math.floor(hs.length * 0.8)] || 1, 4);
  for (;;) {
    let best = null;
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j], lo = Math.min(a.y1 - a.y0, b.y1 - b.y0);
      const over = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0), tall = Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0);
      // 重なりの割合（高さのない線は、間に入っていれば 1）。離れていれば、小さいものだけ近さで決める
      const score = over >= 0 ? (over + 0.01) / (lo + 0.01) : lo < big * 0.6 && -over < big * 0.3 ? 0.3 + over / big : 0;
      if (score > 0 && score >= 0.25 - (tall < big * 1.5 ? 0.25 : 0) && tall < big * 2.4 && (!best || score > best.score)) best = { score, i, j };
    }
    if (!best) break;
    const [b] = lines.splice(best.j, 1), a = lines[best.i];
    a.y0 = Math.min(a.y0, b.y0); a.y1 = Math.max(a.y1, b.y1); a.list.push(...b.list);
  }
  return lines.sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1).map(l => l.list.sort((a, b) => a.x0 - b.x0).map(s => s.p));
}

// ---- 字の形を覚える。直した言葉の形を点の集まりで持っておき、似た形なら同じ言葉と見なす
const N = 64;
export function shapeOf(strokes) {
  const bs = strokes.map(box);
  const x0 = Math.min(...bs.map(b => b.x0)), x1 = Math.max(...bs.map(b => b.x1)), y0 = Math.min(...bs.map(b => b.y0)), y1 = Math.max(...bs.map(b => b.y1));
  let len = 0;
  const each = f => { for (const p of strokes) for (let i = 2; i < p.length; i += 2) f(p[i - 2], p[i - 1], p[i], p[i + 1], Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])); };
  each((a, b, c, d, l) => { len += l; });
  if (!len) return null;
  const pts = [], step = len / N, k = Math.max(x1 - x0, y1 - y0);
  let next = step / 2, at = 0;
  each((a, b, c, d, l) => {
    while (next <= at + l && pts.length < N * 2) { const t = l ? (next - at) / l : 0; pts.push(+((a + (c - a) * t - (x0 + x1) / 2) / k).toFixed(3), +((b + (d - b) * t - (y0 + y1) / 2) / k).toFixed(3)); next += step; }
    at += l;
  });
  while (pts.length < N * 2) pts.push(pts.at(-2) || 0, pts.at(-2) || 0);
  return pts;
}
// 平均で、いちばん近い点までどれだけ離れているか（小さいほど似ている）
export function shapeDist(a, b) {
  const one = (p, q) => {
    let sum = 0;
    for (let i = 0; i < p.length; i += 2) {
      let m = Infinity;
      for (let j = 0; j < q.length; j += 2) m = Math.min(m, (p[i] - q[j]) ** 2 + (p[i + 1] - q[j + 1]) ** 2);
      sum += Math.sqrt(m);
    }
    return sum / (p.length / 2);
  };
  return Math.max(one(a, b), one(b, a));
}

// 1行分の線を、高さ48の画像にする
function lineCanvas(strokes) {
  const bs = strokes.map(box);
  const x0 = Math.min(...bs.map(b => b.x0)), x1 = Math.max(...bs.map(b => b.x1)), y0 = Math.min(...bs.map(b => b.y0)), y1 = Math.max(...bs.map(b => b.y1));
  const k = Math.min(36 / Math.max(y1 - y0, (x1 - x0) / 25, 1), 8);
  const w = Math.max(48, Math.ceil((x1 - x0) * k + 20));
  const c = document.createElement('canvas');
  c.width = Math.max(320, w); c.height = 48;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, 48);
  g.strokeStyle = '#000'; g.lineWidth = 2.6; g.lineCap = g.lineJoin = 'round';
  const oy = (48 - (y1 - y0) * k) / 2;
  for (const p of strokes) {
    g.beginPath();
    for (let i = 0; i < p.length; i += 2) g[i ? 'lineTo' : 'moveTo']((p[i] - x0) * k + 10, (p[i + 1] - y0) * k + oy);
    if (p.length === 2) g.lineTo((p[0] - x0) * k + 10.1, (p[1] - y0) * k + oy);
    g.stroke();
  }
  return { c, w };
}

// strokes: [[x0,y0,x1,y1,...], ...] → 読み取った文字
export async function readInk(strokes) {
  if (!strokes.length) return '';
  const out = [];
  for (const line of splitLines(strokes)) out.push(await readCanvas(lineCanvas(line)));
  return out.filter(Boolean).join(' ').replace(/√/g, 'V'); // 台本では「√」は使わず、VTR などの V がこう読まれる
}

// 印刷された文字を読む。canvas の中の r（1行分の四角、画素）
export async function readPrint(canvas, r) {
  const pad = r.h * 0.2, sh = r.h + pad * 2, w = Math.max(16, Math.min(1600, Math.round((r.w + pad * 2) * 48 / sh)));
  const c = document.createElement('canvas');
  c.width = Math.max(320, w); c.height = 48;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, 48);
  g.drawImage(canvas, r.x - pad, r.y - pad, r.w + pad * 2, sh, 0, 0, w, 48);
  return readCanvas({ c, w });
}

async function readCanvas({ c, w }) {
  const { ort, ses, chars } = await loadOcr();
  {
    const d = c.getContext('2d').getImageData(0, 0, c.width, 48).data, n = c.width * 48;
    const x = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      if (i % c.width >= w) continue; // 余白は 0
      for (let ch = 0; ch < 3; ch++) x[ch * n + i] = d[i * 4 + 2 - ch] / 127.5 - 1;
    }
    const r = (await ses.run({ [ses.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, 48, c.width]) }))[ses.outputNames[0]];
    const [, T, C] = r.dims;
    let prev = 0, s = '';
    for (let t = 0; t < T; t++) {
      let best = 0, bv = -Infinity;
      for (let k = 0; k < C; k++) if (r.data[t * C + k] > bv) { bv = r.data[t * C + k]; best = k; }
      if (best && best !== prev && bv > 0.3) s += chars[best] ?? '';
      prev = best;
    }
    return s.trim();
  }
}
