/* Tallygrain app: UI wiring around TallygrainAnalysis. */
(function () {
  'use strict';
  const A = window.TallygrainAnalysis;
  const $ = id => document.getElementById(id);

  // Sample images shipped in samples/ (see samples/CREDITS.md). Scale values are per image.
  const SAMPLES = [
    { id: 'synthetic', label: 'Synthetic test pattern', gen: true },
    { id: 'gold', label: 'SEM: Au on carbon (×200k)', src: 'samples/sem/gold_on_carbon_jeol.jpg', barNm: 100, barPx: 82, crop: 7, bright: true, minArea: 20, elong: 1.5 },
    { id: 'sio2', label: 'STEM: SiO₂ spheres (HAADF)', src: 'samples/tem/sio2_haadf.png', barNm: 8.5524, barPx: 1, crop: 0, bright: true, minArea: 4, elong: 1.5 },
    { id: 'jeol', label: 'STEM: nanoparticles (HAADF)', src: 'samples/tem/jeol_haadf.png', barNm: 1.2490, barPx: 1, crop: 0, bright: true, minArea: 8, elong: 1.5 },
    { id: 'ru', label: 'STEM: Ru catalyst (AI model, size in px)', src: 'samples/tem/ru_catalyst_ardagen.jpg', barNm: 1, barPx: 1, crop: 0, bright: true, minArea: 4, elong: 1.5, method: 'ai' },
    { id: 'cathode', label: 'SEM: LiCoVO₄ cathode (dense)', src: 'samples/sem/cathode_licovo4_tescan.jpg', barNm: 1000, barPx: 387, crop: 9, bright: true, minArea: 200, elong: 1.5 }
  ];

  const MAX_W = 1600, MIN_W = 512;
  const src = document.createElement('canvas');
  const sctx = src.getContext('2d', { willReadFrequently: true });
  const view = $('view'), vctx = view.getContext('2d');
  let srcData = null;          // ImageData of the working image
  let scaleFactor = 1;         // working px / original px
  let result = null, summary = null;
  let excluded = [];           // [{x,y}] in working-image px
  let included = [];           // [{x,y}] clusters the user chose to keep
  let edits = [];              // hand edits replayed on each run: {t:'add',pts} | {t:'split',a,b} | {t:'merge',a,b}
  let history = [];            // undo stack of {excluded, included, edits}
  let tool = 'exclude';        // 'exclude' | 'add' | 'split' | 'merge'
  let drag = null;             // outline / cut line being drawn: {pts:[[x,y],...]}
  let mergeFrom = null;        // first click of a merge: {x, y, id}
  let selected = 0;            // component id
  let zoom = 1, fitMode = true;
  let name = '';
  let truth = null;
  let bright = true;
  let method = 'threshold';     // 'threshold' or 'ai'
  let texture = 'auto';         // textured-support mode: 'auto', 'on' or 'off'
  let fringes = 'auto';         // lattice-fringe (HRTEM) mode: 'auto', 'on' or 'off'
  let sizeMeasure = 'eq';       // size the stats/histogram report: 'eq' (equivalent circle), 'feretMax', 'feretMin'
  let annotBoxes = [];          // scale bar / label drawn on the image (not in an info strip): ignored as particles
  const SIZE_NAMES = { eq: ['Equivalent diameter', 'mean d', 'd'], feretMax: ['Max Feret diameter', 'mean Feret max', 'Feret max'], feretMin: ['Min Feret diameter', 'mean Feret min', 'Feret min'] };
  const SIZE_HINTS = {
    eq: 'Diameter of a circle with the same area. Best for round particles.',
    feretMax: 'Longest width across each particle, like a line drawn by hand along the long axis (ImageJ "Feret").',
    feretMin: 'Shortest width across each particle. With Max Feret, gives length and width of rods.'
  };
  let prob = null, probFor = null, modelBusy = false, modelMs = 0;
  // Three models: 'supported' (bright particles on catalyst supports), 'dispersed' (clean film) and 'carbon' (dark
  // particles on grainy carbon). aiModel is 'auto' or one of them.
  const MODELS = { supported: 'models/tallygrain-unet.onnx', dispersed: 'models/tallygrain-unet-dispersed.onnx', carbon: 'models/tallygrain-unet-carbon.onnx' };
  const sessions = {}; let aiModel = 'auto', probs = {}, choice = null;
  let scaleBox = null, ocrWorker = null, ocrPsm = '11', scaleJob = 0;
  // Batch: every opened image is kept with its own settings and hand edits, so several images of one
  // sample can be combined into one distribution. Samples are shown on their own and are not part of it.
  let images = [];              // [{ name, img (ImageData), sf, settings, excluded, included, edits, history, bar, annotBoxes, msgs, probs, particles, scaled }]
  let cur = null;               // the batch entry on screen (null while a sample is shown)
  let scope = 'image';          // results for 'image' (the one on screen) or 'all' (every image in the batch)
  let runWaiters = [];          // resolved when run() has produced a result (the AI model is async)

  /* ---------- Synthetic sample ---------- */
  function rng(s) { return function () { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function gauss(r) { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
  function makeSynthetic(seed) {
    const W = 640, H = 480, r = rng(seed);
    src.width = W; src.height = H;
    const g = sctx, bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#323232'); bg.addColorStop(1, '#262626');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const parts = []; let tries = 0;
    while (parts.length < 110 && tries < 8000) {
      tries++;
      const rad = Math.exp(Math.log(13) + 0.22 * gauss(r)), x = r() * W, y = r() * H, k = r() < 0.06 ? 0.85 : 1.08;
      if (parts.some(p => Math.hypot(p.x - x, p.y - y) < (p.r + rad) * k)) continue;
      parts.push({ x, y, r: rad });
    }
    for (const p of parts) {
      const gr = g.createRadialGradient(p.x - p.r * .25, p.y - p.r * .3, p.r * .1, p.x, p.y, p.r);
      gr.addColorStop(0, '#d2d2d2'); gr.addColorStop(.72, '#b0b0b0'); gr.addColorStop(.92, '#ececec'); gr.addColorStop(1, 'rgba(200,200,200,0.15)');
      g.fillStyle = gr; g.beginPath(); g.arc(p.x, p.y, p.r, 0, Math.PI * 2); g.fill();
    }
    const im = g.getImageData(0, 0, W, H), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, d[i] + gauss(r) * 16)); d[i] = d[i + 1] = d[i + 2] = v; }
    g.putImageData(im, 0, 0);
    const inside = parts.filter(p => p.x - p.r > 1 && p.y - p.r > 1 && p.x + p.r < W - 1 && p.y + p.r < H - 1).map(p => p.r * 2 * 2.5);
    truth = { mean: inside.reduce((a, b) => a + b, 0) / inside.length, n: inside.length };
  }

  /* ---------- Loading ---------- */
  function setSettings(s) {
    $('barNm').value = s.barNm; $('barPx').value = s.barPx; $('crop').value = s.crop;
    $('minArea').value = s.minArea; $('elong').value = s.elong; $('solid').value = s.solid != null ? s.solid : 0.85;
    setPolarity(s.bright !== false);
    $('polAuto').textContent = ''; $('cropAuto').textContent = '';
    setMethod(s.method || 'threshold');
    setTexture(s.texture || 'auto'); setFringes(s.fringes || 'auto');
    $('autoThr').checked = true; $('thr').disabled = true;
  }

  function afterLoad(label, entry) {
    scaleBox = null; annotBoxes = []; scaleJob++; scaleMsg(''); $('scaleBusy').textContent = '';
    srcData = entry && entry.img ? entry.img : sctx.getImageData(0, 0, src.width, src.height);
    if (entry && !entry.img) { entry.img = srcData; entry = null; }  // a new batch image: nothing to restore
    view.width = src.width; view.height = src.height;
    excluded = []; included = []; edits = []; history = []; drag = null; mergeFrom = null;
    if (entry && entry.img) {  // reopening a batch image: bring back its edits and scale-bar box
      ({ excluded, included, edits, history, annotBoxes } = entry);
      excluded = excluded.slice(); included = included.slice(); edits = edits.slice(); history = history.slice(); annotBoxes = annotBoxes.slice();
      if (entry.bar) scaleBox = { bar: entry.bar, img: srcData };
      probs = entry.probs || {}; probFor = null;
    }
    updateEditUi();
    selected = 0; name = label; fitMode = true;
    $('filename').textContent = label + '  ·  ' + Math.round(src.width / scaleFactor) + ' × ' + Math.round(src.height / scaleFactor) + ' px';
    applyZoom();
    run();
  }

  function loadSample(id) {
    leaveEntry(); setScope('image');
    const s = SAMPLES.find(x => x.id === id) || SAMPLES[0];
    $('sample').value = s.id;
    if (s.gen) {
      scaleFactor = 1;
      makeSynthetic(7 + Math.floor(Math.random() * 1000));
      setSettings({ barNm: 200, barPx: 80, crop: 0, bright: true, minArea: 40, elong: 1.5 });
      afterLoad('synthetic_pattern.png');
      return;
    }
    const img = new Image();
    img.onload = () => {
      truth = null;
      drawImage(img);
      setSettings(s);
      afterLoad(s.src.split('/').pop());
    };
    img.onerror = () => status('Could not load ' + s.src + '. Open the app through a web server (see README), not as a local file.');
    img.src = s.src;
  }

  function drawImage(img) {
    // Large images are downsampled for speed; small ones (e.g. 128 px STEM frames) are upsampled
    // up to 4x so the distance transform has enough pixels per particle to find the necks.
    scaleFactor = img.naturalWidth > MAX_W ? MAX_W / img.naturalWidth : Math.min(4, Math.max(1, MIN_W / img.naturalWidth));
    sctx.imageSmoothingEnabled = true; sctx.imageSmoothingQuality = 'high';
    src.width = Math.round(img.naturalWidth * scaleFactor);
    src.height = Math.round(img.naturalHeight * scaleFactor);
    sctx.drawImage(img, 0, 0, src.width, src.height);
  }

  // Open one image file as a new batch entry. Resolves once the scale bar has been read and the image analysed.
  function loadFile(file) {
    if (!file || !/^image\//.test(file.type)) { status('That file is not an image. Use PNG, JPG, BMP or a browser-readable TIFF.'); return Promise.resolve(); }
    return new Promise(done => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = async () => {
      leaveEntry();
      truth = null; drawImage(img); URL.revokeObjectURL(url);
      $('sample').value = '';
      const px = sctx.getImageData(0, 0, src.width, src.height).data;
      // Microscope info strip under the image (text on a flat band): ignore just that band, or nothing.
      const strip = A.detectInfoStrip(px, src.width, src.height), crop = strip ? strip.pct : 0;
      // Guess whether particles are bright or dark; the Bright/Dark buttons still override it.
      const pol = A.detectPolarity(px, src.width, src.height, crop);
      setSettings({ barNm: $('barNm').value, barPx: $('barPx').value, crop, bright: pol.bright, minArea: 20, elong: 1.5, method });  // keep the chosen method
      $('polAuto').textContent = 'Auto-detected: ' + (pol.bright ? 'bright' : 'dark') + ' particles' + (pol.confident ? '.' : ' (unsure, check the outlines).') + ' Click to change.';
      $('cropAuto').textContent = strip ? 'Info strip found: ignoring the bottom ' + crop + '% (darkened).' : 'No info strip found, so the whole image is used.';
      const entry = { name: file.name, sf: scaleFactor, particles: [], scaled: false };
      images.push(entry); cur = entry;
      afterLoad(file.name, entry);
      await detectScale();
      saveEntry(); renderBatch(); done();
    };
    img.onerror = () => { status('The browser could not read ' + file.name + '. 16-bit TIFFs often fail; export as PNG first.'); done(); };
    img.src = url;
    });
  }
  // Open several files: each becomes a batch image. Starting from a sample begins a fresh batch.
  let loading = false;
  async function loadFiles(list) {
    const files = [...list].filter(f => f && /^image\//.test(f.type));
    if (!files.length) { if (list.length) status('That file is not an image. Use PNG, JPG, BMP or a browser-readable TIFF.'); return; }
    if (loading) { status('Still opening the previous images, try again in a moment.'); return; }
    loading = true;
    try {
      for (let k = 0; k < files.length; k++) {
        if (files.length > 1) $('batchBusy').textContent = 'opening ' + (k + 1) + ' of ' + files.length + '…';
        await loadFile(files[k]);
      }
    } finally { loading = false; $('batchBusy').textContent = ''; }
    if (files.length > 1 && images.length > 1) setScope('all');
    renderBatch();
  }

  /* ---------- Batch ---------- */
  const SETTING_IDS = ['barNm', 'barPx', 'crop', 'minArea', 'elong', 'solid', 'thr', 'bgCell', 'splitStrength', 'texSens'];
  const CHECK_IDS = ['autoThr', 'flatten', 'split'];
  function getSettings() {
    const o = { bright, method, texture, fringes, aiModel };
    for (const id of SETTING_IDS) o[id] = $(id).value;
    for (const id of CHECK_IDS) o[id] = $(id).checked;
    return o;
  }
  function applySettings(o, keepScale) {
    for (const id of SETTING_IDS) if (!(keepScale && (id === 'barNm' || id === 'barPx' || id === 'crop'))) $(id).value = o[id];
    for (const id of CHECK_IDS) $(id).checked = o[id];
    $('thr').disabled = $('autoThr').checked; $('thrVal').textContent = $('thr').value;
    $('bgCell').disabled = !$('flatten').checked; $('splitStrength').disabled = !$('split').checked;
    setPolarity(o.bright); setMethod(o.method); setTexture(o.texture); setFringes(o.fringes || 'auto');
    if (o.aiModel !== aiModel) setAiModel(o.aiModel);
  }
  // Copy what is on screen into the current batch entry.
  function saveEntry() {
    const e = cur; if (!e) return;
    e.settings = getSettings();
    e.excluded = excluded.slice(); e.included = included.slice(); e.edits = edits.slice(); e.history = history.slice();
    e.annotBoxes = annotBoxes.slice(); e.bar = scaleBox && scaleBox.img === srcData ? scaleBox.bar : null;
    e.msgs = { polAuto: $('polAuto').textContent, cropAuto: $('cropAuto').textContent, scaleAuto: $('scaleAuto').textContent };
    if (probs.img === srcData) e.probs = probs;
  }
  function leaveEntry() { saveEntry(); cur = null; }
  function openEntry(e) {
    if (e === cur) return;
    saveEntry(); cur = e;
    src.width = e.img.width; src.height = e.img.height; sctx.putImageData(e.img, 0, 0);
    scaleFactor = e.sf; truth = null; $('sample').value = '';
    applySettings(e.settings);
    afterLoad(e.name, e);
    $('polAuto').textContent = e.msgs.polAuto; $('cropAuto').textContent = e.msgs.cropAuto; scaleMsg(e.msgs.scaleAuto);
    renderBatch();
  }
  function runAndWait() { return new Promise(r => { runWaiters.push(r); run(); }); }
  // Particles of every batch image that has a scale, each tagged with its image.
  function batchParticles() {
    const out = [];
    images.forEach((e, k) => { if (e.scaled) for (const p of e.particles) out.push({ ...p, img: k + 1, imgName: e.name }); });
    return out;
  }
  function setScope(sc) {
    scope = sc;
    $('scope').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === sc)));
    if (result) { refreshSummary(); renderStats(); drawHist(); }
  }
  function refreshSummary() {
    summary = A.summarize(scope === 'all' && images.length ? batchParticles() : result.comps, sizeMeasure);
    if (scope === 'all') { summary.clusters = images.reduce((a, e) => a + (e.clusters || 0), 0); summary.edge = images.reduce((a, e) => a + (e.edge || 0), 0); }
  }
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function renderBatch() {
    $('batchGroup').hidden = !images.length;
    $('scopeField').hidden = images.length < 2;
    if (images.length < 2 && scope === 'all') setScope('image');
    $('scopeAll').textContent = 'All ' + images.length + ' images';
    $('batchList').innerHTML = images.map((e, k) => {
      const s = A.summarize(e.particles, sizeMeasure);
      return '<li data-k="' + k + '"' + (e === cur ? ' class="sel"' : '') + '><span class="bi-name" title="' + esc(e.name) + '">' + (k + 1) + '. ' + esc(e.name) + '</span>' +
        '<span class="bi-n">' + (e.scaled ? s.n + ' · D50 ' + fmt(s.d50) + ' nm' : '<em>no scale</em>') + '</span>' +
        '<button type="button" class="bi-x" data-x="' + k + '" aria-label="Remove ' + esc(e.name) + ' from the batch" title="Remove">×</button></li>';
    }).join('');
    const missing = images.filter(e => !e.scaled).length;
    $('batchNote').textContent = missing ? missing + ' image' + (missing > 1 ? 's have' : ' has') + ' no scale yet and ' + (missing > 1 ? 'are' : 'is') + ' left out of the combined result.' : '';
  }
  function removeEntry(k) {
    const e = images[k]; if (!e) return;
    images.splice(k, 1);
    if (e === cur) { cur = null; if (images.length) openEntry(images[Math.min(k, images.length - 1)]); else loadSample('gold'); }
    renderBatch(); if (result) { refreshSummary(); renderStats(); drawHist(); }
  }
  // Use the detection settings on screen for every batch image (each keeps its own scale, crop and edits).
  async function settingsToAll() {
    if (!cur || images.length < 2 || loading) return;
    loading = true;
    const home = cur, st = getSettings();
    try {
      for (const e of images) {
        if (e === home) continue;
        $('batchBusy').textContent = 'updating ' + e.name + '…';
        openEntry(e); applySettings(st, true); await runAndWait();
      }
      saveEntry();
      openEntry(home); await runAndWait();
    } finally { loading = false; $('batchBusy').textContent = ''; }
  }

  /* ---------- Analysis ---------- */
  function nmPerPx() {
    const nm = parseFloat($('barNm').value), px = parseFloat($('barPx').value);
    return (nm > 0 && px > 0) ? (nm / px) / scaleFactor : NaN;
  }

  /* ---------- Scale bar: find the bar, read its label with OCR (tesseract.js, loaded on first use) ---------- */
  async function ensureOcr() {
    if (ocrWorker) return ocrWorker;
    if (!window.Tesseract) await loadScript('vendor/tesseract/tesseract.min.js');
    const base = new URL('vendor/tesseract/', location.href).href;
    ocrWorker = await Tesseract.createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base, langPath: base + 'lang', gzip: true, cacheMethod: 'none' });
    await ocrWorker.setParameters({ tessedit_pageseg_mode: '11' });  // sparse text
    ocrPsm = '11';
    return ocrWorker;
  }
  function cropCanvas(c) {
    const cv = document.createElement('canvas'); cv.width = c.width; cv.height = c.height;
    cv.getContext('2d').putImageData(new ImageData(c.data, c.width, c.height), 0, 0); return cv;
  }
  function scaleMsg(t) { $('scaleAuto').hidden = !t; $('scaleAuto').textContent = t || ''; }
  async function detectScale() {
    if (!srcData) return;
    const job = ++scaleJob, img = srcData, w = src.width, h = src.height;
    const bar = TallygrainScalebar.findBar(img.data, w, h);
    scaleBox = bar ? { bar, img } : null; annotBoxes = []; draw();
    if (!bar) { scaleMsg('No scale bar found. Enter the scale by hand.'); return; }
    // A bar drawn on the image itself (no info strip) would otherwise be counted as a particle or cluster.
    const m = Math.max(2, bar.thick);
    annotBoxes = [{ x0: bar.x0 - m, y0: bar.y0 - m, x1: bar.x1 + m, y1: bar.y1 + m, whole: true }];
    const barPxOrig = bar.len / scaleFactor;
    $('scaleBusy').textContent = 'reading label…';
    let best = null;
    try {
      const worker = await ensureOcr(), results = [];
      // Tight letter-row crops first (read as one line of text), then the wider boxes around the bar.
      const crops = TallygrainScalebar.labelLines(img.data, w, h, bar).concat(TallygrainScalebar.labelCrops(img.data, w, h, bar));
      for (const c of crops) {
        const psm = c.psm === 7 ? '7' : '11';
        if (psm !== ocrPsm) { await worker.setParameters({ tessedit_pageseg_mode: psm }); ocrPsm = psm; }
        const r = (await worker.recognize(cropCanvas(c), {}, { text: true, blocks: true })).data;
        if (job !== scaleJob) return;  // a newer image was opened
        const lines = []; for (const bl of r.blocks || []) for (const pa of bl.paragraphs) for (const ln of pa.lines) lines.push({ text: ln.text, bbox: ln.bbox, confidence: ln.confidence });
        results.push({ crop: c, text: r.text, confidence: r.confidence, lines });
        best = TallygrainScalebar.pickLabel(bar, results);
        if (best && best.score >= 80) break;
      }
    } catch (e) { best = null; console.warn('OCR failed', e); }
    if (job !== scaleJob) return;
    $('scaleBusy').textContent = '';
    $('barPx').value = +barPxOrig.toFixed(1);
    if (best) {
      // Ignore marks that sit entirely inside the box where the label was read (the label's characters).
      const c = best.box;
      if (c) annotBoxes.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, whole: false });
      $('barNm').value = +best.nm.toPrecision(6);
      scaleMsg('Read the scale bar as ' + best.value + ' ' + best.unit + ' = ' + barPxOrig.toFixed(1) + ' px' + (best.guessed ? ' (label partly guessed: "' + best.text + '")' : '') + '. Check the cyan outline and fix the fields if this is wrong.');
    } else {
      $('barNm').value = '';  // do not leave the previous image's value next to this bar
      scaleMsg('Found a bar of ' + barPxOrig.toFixed(1) + ' px (cyan outline) but could not read its label. Type its length in nm.');
    }
    run();
  }

  /* ---------- AI model (ONNX Runtime Web, loaded on first use) ---------- */
  function loadScript(url) {
    return new Promise((ok, fail) => { const t = document.createElement('script'); t.src = url; t.onload = ok; t.onerror = () => fail(new Error('could not load ' + url)); document.head.appendChild(t); });
  }
  async function ensureSession(name) {
    if (sessions[name]) return sessions[name];
    if (!window.ort) await loadScript('vendor/onnxruntime-web/ort.wasm.min.js');
    ort.env.wasm.wasmPaths = 'vendor/onnxruntime-web/';
    ort.env.wasm.numThreads = 1;
    sessions[name] = await ort.InferenceSession.create(MODELS[name], { executionProviders: ['wasm'] });
    return sessions[name];
  }
  // Same preprocessing as model/train.py: grayscale, per-image zero mean / unit variance, pad to a multiple of 16.
  async function computeProb(session) {
    const w = src.width, h = src.height, d = srcData.data, N = w * h;
    const W = Math.ceil(w / 16) * 16, H = Math.ceil(h / 16) * 16;
    const g = new Float32Array(N); let mean = 0;
    for (let i = 0; i < N; i++) { g[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2]; mean += g[i]; }
    mean /= N; let v = 0; for (let i = 0; i < N; i++) v += (g[i] - mean) * (g[i] - mean);
    const sd = Math.sqrt(v / N) + 1e-6, x = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
      const sy = Math.min(y, h - 1), sx = Math.min(xx, w - 1);  // edge padding
      x[y * W + xx] = (g[sy * w + sx] - mean) / sd;
    }
    const out = await session.run({ image: new ort.Tensor('float32', x, [1, 1, H, W]) });
    const p = out.prob.data, fg = new Float32Array(N), core = new Float32Array(N);
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) { fg[y * w + xx] = p[y * W + xx]; core[y * w + xx] = p[W * H + y * W + xx]; }
    return { fg, core };
  }
  function setMethod(m) {
    method = m;
    $('method').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === m)));
    document.querySelector('.thr-only').hidden = m === 'ai';
    $('aiNote').hidden = m !== 'ai';
    $('aiModelField').hidden = m !== 'ai';
  }
  function setAiModel(m) {
    aiModel = m; probFor = null;
    $('aiModel').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === m)));
  }
  // Run the model(s) the current setting needs on the current image, then pick the probability maps to use.
  async function modelProb() {
    if (probs.img !== srcData) probs = { img: srcData };
    const store = probs;
    const get = async name => {
      if (!store[name]) store[name] = await computeProb(await ensureSession(name));
      return store[name];
    };
    if (aiModel === 'auto') {
      if (A.needsCarbonModel(srcData.data, src.width, src.height, bright, +$('crop').value || 0)) {
        choice = { pick: 'carbon' }; $('aiPick').textContent = 'Auto picked: carbon (dark particles on a grainy support)'
          + (A.detectFringes(srcData.data, src.width, src.height, +$('crop').value || 0).hrtem ? '. Lattice fringes found: compare with Threshold, which has a mode for them and may find more particles.' : '');
        return get('carbon');
      }
      await get('supported'); await get('dispersed');
      choice = A.chooseModel(srcData.data, src.width, src.height, store.supported, store.dispersed);
      $('aiPick').textContent = 'Auto picked: ' + choice.pick + ' (centre ratio ' + choice.ratio.toFixed(2) + ', texture ' + choice.texture.toFixed(2) + ')';
      return store[choice.pick];
    }
    choice = { pick: aiModel }; $('aiPick').textContent = '';
    return get(aiModel);
  }

  function run() {
    if (!srcData) return;
    if (method === 'ai' && probFor !== srcData) {
      if (!modelBusy) {
        modelBusy = true;
        const t0 = performance.now();
        status('Running the AI model on ' + src.width + ' × ' + src.height + ' px… (first run downloads the model)');
        modelProb().then(p => {
          prob = p; probFor = srcData; modelBusy = false; modelMs = performance.now() - t0; run();
        }).catch(e => { modelBusy = false; setMethod('threshold'); status('The AI model could not run: ' + e.message + '. Switched back to threshold.'); run(); });
      }
      return;
    }
    const s = nmPerPx();
    $('nmpx').textContent = isFinite(s) ? (s * scaleFactor).toFixed(s * scaleFactor < 1 ? 4 : 3) + ' nm/px' : 'set the scale';
    result = A.analyze(srcData.data, src.width, src.height, {
      nmPerPx: isFinite(s) ? s : 1,
      bright,
      minCore: method === 'ai' && choice && choice.pick === 'carbon' ? A.CARBON_MIN_CORE : 0,
      minArea: Math.max(1, +$('minArea').value || 1) * scaleFactor * scaleFactor,
      elongMax: Math.max(1.05, +$('elong').value || 1.5),
      solidityMin: Math.max(0, Math.min(1, +$('solid').value || 0)),
      cropPct: +$('crop').value || 0,
      threshold: $('autoThr').checked ? null : +$('thr').value,
      flatten: $('flatten').checked,
      bgCell: Math.max(0, +$('bgCell').value || 0) * scaleFactor,
      split: $('split').checked,
      splitStrength: Math.max(0.3, Math.min(2, +$('splitStrength').value || 1)),
      prob: method === 'ai' ? prob : null,
      texture,
      fringes,
      annotBoxes,
      edits,
      included,
      textureOpt: { kHi: Math.max(1.5, Math.min(8, +$('texSens').value || 3)) },
      excluded
    });
    if (mergeFrom && !result.labels[Math.round(mergeFrom.y) * src.width + Math.round(mergeFrom.x)]) mergeFrom = null;
    if (method !== 'ai') {
      // Textured-support and fringe modes replace the global threshold, so hide the controls that do not apply.
      const fr = result.fringes;
      $('globalThr').hidden = result.textured || !!fr;
      $('texSensRow').hidden = !result.textured && !fr;
      $('fringeInfo').textContent = fr
        ? (fringes === 'auto' ? 'Lattice fringes detected, so ' : '') + 'stripes are blurred away (' + fmt(fr.smooth / scaleFactor, 1) + ' px) and particles are found by contrast, with the stripe patterns used to join and rescue crystals.'
          + (fr.spacing ? ' Typical fringe spacing: ' + (isFinite(s) ? fmt(fr.spacing * s, 3) + ' nm.' : fmt(fr.spacing / scaleFactor, 1) + ' px.') : ' No clear fringes found.')
        : 'For high-resolution images where the atomic planes show as stripes inside each particle.' + (fringes === 'auto' && !bright && texture === 'auto' ? ' None found here; if you can see stripes, choose On.' : '');
      $('texInfo').textContent = fr ? 'Not used: lattice-fringe mode is on.' : result.textured
        ? (texture === 'auto' ? 'Grainy support detected (texture score ' + fmt(result.textureScore, 2) + '), so ' : '') + 'particles are found by contrast against the support around them. Raise the strength to drop faint spots, lower it to catch fainter particles.'
        : (texture === 'auto' && result.textureScore != null ? 'Support looks clean (texture score ' + fmt(result.textureScore, 2) + ', switches on above ' + A.TEXTURE_CUTOFF + '), so one threshold is used.' : 'One threshold is used for the whole image.');
    }
    if (result.threshold != null) {
      if ($('autoThr').checked) { $('thr').value = result.autoThreshold; }
      $('thrVal').textContent = result.threshold;
    }
    if (cur && cur.img === srcData) {
      cur.particles = result.comps.filter(c => c.cls === 'ok').map(c => ({ cls: 'ok', dNm: c.dNm, feretMaxNm: c.feretMaxNm, feretMinNm: c.feretMinNm, areaNm2: c.areaNm2, ar: c.ar, cx: c.cx / scaleFactor, cy: c.cy / scaleFactor }));
      cur.scaled = isFinite(s);
      const cnt = k => result.comps.filter(c => c.cls === k).length;
      cur.clusters = cnt('cluster'); cur.edge = cnt('edge');
      saveEntry(); renderBatch();
    }
    refreshSummary();
    $('manualCount').textContent = result.comps.filter(c => c.cls === 'manual').length;
    updateEditUi();
    draw(); renderStats(); renderTable(); drawHist();
    status();
    runWaiters.splice(0).forEach(f => f());
  }

  /* ---------- Rendering ---------- */
  const COL = { added: [61, 220, 132], ok: [242, 183, 56], cluster: [255, 106, 77], edge: [141, 151, 163], manual: [176, 92, 255], sel: [56, 209, 255] };
  function draw() {
    const w = src.width, h = src.height;
    const out = vctx.createImageData(w, h), o = out.data, d = srcData.data;
    o.set(d);
    if (result && $('showOverlay').checked) {
      const L = result.labels, comps = result.comps, hE = result.hEff;
      for (let y = 0; y < hE; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x, l = L[i]; if (!l) continue;
          const c = comps[l - 1]; if (c.cls === 'small' || c.cls === 'annot') continue;
          const isSel = l === selected || (mergeFrom && l === mergeFrom.id);
          const b = x === 0 || L[i - 1] !== l || x === w - 1 || L[i + 1] !== l || y === 0 || L[i - w] !== l || y === hE - 1 || L[i + w] !== l;
          if (b) { const col = isSel ? COL.sel : (c.cls === 'ok' && (c.edited || c.kept)) ? COL.added : COL[c.cls]; o[4 * i] = col[0]; o[4 * i + 1] = col[1]; o[4 * i + 2] = col[2]; }
          else if (isSel) { o[4 * i] = o[4 * i] * .6 + 56 * .4; o[4 * i + 1] = o[4 * i + 1] * .6 + 209 * .4; o[4 * i + 2] = o[4 * i + 2] * .6 + 255 * .4; }
        }
      }
      for (let i = w * hE; i < w * h; i++) { o[4 * i] *= .3; o[4 * i + 1] *= .3; o[4 * i + 2] *= .3; }
    }
    vctx.putImageData(out, 0, 0);
    if (scaleBox && scaleBox.img === srcData) {  // outline of the detected scale bar
      const b = scaleBox.bar, m = Math.max(3, b.thick);
      vctx.save(); vctx.strokeStyle = '#38d1ff'; vctx.lineWidth = Math.max(2, w / 400); vctx.setLineDash([6, 4]);
      vctx.strokeRect(b.x0 - m, b.y0 - m, b.len + 2 * m, b.thick + 2 * m); vctx.restore();
    }
    if (drag && drag.pts.length > 1) {  // outline or cut line being drawn
      vctx.save(); vctx.lineWidth = Math.max(1.5, 2 / zoom); vctx.strokeStyle = tool === 'split' ? '#ff6a4d' : '#3ddc84';
      vctx.beginPath(); vctx.moveTo(drag.pts[0][0], drag.pts[0][1]);
      for (const p of drag.pts) vctx.lineTo(p[0], p[1]);
      if (tool === 'add') vctx.closePath();
      vctx.stroke(); vctx.restore();
    }
  }

  const fmt = (v, k = 1) => isFinite(v) ? v.toFixed(k) : '–';
  function renderStats() {
    const s = summary;
    const cells = [
      [s.n, 'measured', true], [fmt(s.mean) + ' nm', SIZE_NAMES[sizeMeasure][1], true], [fmt(s.sd) + ' nm', 'std. dev.'],
      [fmt(s.d10), 'D10 (nm)'], [fmt(s.d50), 'D50 (nm)'], [fmt(s.d90), 'D90 (nm)'],
      [isFinite(s.cv) ? (100 * s.cv).toFixed(0) + '%' : '–', 'CV'], [s.clusters, 'clusters'], [s.edge, 'cut by edge']
    ];
    $('stats').innerHTML = cells.map(([v, l, k]) => '<div class="stat' + (k ? ' key' : '') + '"><b>' + v + '</b><span>' + l + '</span></div>').join('');
  }

  function renderTable() {
    const ok = result.comps.filter(c => c.cls === 'ok');
    const tb = $('table').tBodies[0];
    tb.innerHTML = ok.map((c, k) => '<tr data-id="' + c.id + '"' + (c.id === selected ? ' class="sel"' : '') + '><td>' + (k + 1) + '</td><td>' + fmt(c.dNm) + '</td><td>' + fmt(c.feretMaxNm) + '</td><td>' + fmt(c.feretMinNm) + '</td><td>' + fmt(c.ar, 2) + '</td></tr>').join('')
      || '<tr><td colspan="5" style="text-align:left;color:var(--muted)">No particles measured. Check the threshold and polarity.</td></tr>';
  }

  function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function drawHist(target) {
    const c = target || $('hist'), dpr = target ? 2 : (window.devicePixelRatio || 1);
    const W = target ? 640 : (c.clientWidth || 300), H = target ? 340 : 170;
    c.width = W * dpr; c.height = H * dpr;
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ink = target ? '#333' : cssVar('--muted'), acc = target ? '#1f5fd1' : cssVar('--accent'), line = target ? '#ddd' : cssVar('--line');
    if (target) { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); }
    g.font = '11px "IBM Plex Mono", monospace'; g.fillStyle = ink;
    const ds = summary ? summary.sorted : [];
    if (ds.length < 2) { g.fillText('Not enough particles to plot', 8, 20); $('binInfo').textContent = ''; return; }
    const lo = Math.floor(ds[0]), hi = Math.ceil(ds[ds.length - 1]);
    const bins = Math.min(24, Math.max(6, Math.round(Math.sqrt(ds.length)))), bw = (hi - lo) / bins || 1;
    const cnt = new Array(bins).fill(0); ds.forEach(v => cnt[Math.min(bins - 1, Math.floor((v - lo) / bw))]++);
    const max = Math.max(...cnt), pl = 30, pr = 10, pt = target ? 30 : 8, pb = 24, iw = W - pl - pr, ih = H - pt - pb;
    if (target) { g.font = '13px sans-serif'; g.fillText((scope === 'all' ? images.length + ' images combined' : (name || 'image')) + '  ·  ' + SIZE_NAMES[sizeMeasure][0] + '  ·  n = ' + ds.length + '  ·  mean ' + fmt(summary.mean) + ' nm', pl, 18); g.font = '11px monospace'; }
    g.strokeStyle = line; g.lineWidth = 1;
    for (let k = 0; k <= 2; k++) {
      const y = pt + ih - ih * k / 2;
      g.beginPath(); g.moveTo(pl, y + .5); g.lineTo(W - pr, y + .5); g.stroke();
      g.fillStyle = ink; g.textAlign = 'right'; g.fillText(String(Math.round(max * k / 2)), pl - 6, y + 4);
    }
    g.fillStyle = acc;
    cnt.forEach((v, k) => { const x = pl + iw * k / bins, b = iw / bins, hh = ih * v / max; g.fillRect(x + 1, pt + ih - hh, Math.max(1, b - 2), hh); });
    // D50 marker
    const x50 = pl + iw * (summary.d50 - lo) / (hi - lo || 1);
    g.strokeStyle = ink; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x50 + .5, pt); g.lineTo(x50 + .5, pt + ih); g.stroke(); g.setLineDash([]);
    g.fillStyle = ink; g.textAlign = 'left'; g.fillText(lo + ' nm', pl, H - 7);
    g.textAlign = 'right'; g.fillText(hi + ' nm', W - pr, H - 7);

    if (!target) $('binInfo').textContent = bins + ' bins of ' + fmt(bw) + ' nm · dashed = D50';
  }

  function status(msg) {
    if (msg) { $('status').textContent = msg; return; }
    const s = nmPerPx();
    const parts = [
      Math.round(src.width / scaleFactor) + '×' + Math.round(src.height / scaleFactor) + ' px',
      (isFinite(s) ? (s * scaleFactor).toFixed(3) + ' nm/px' : 'no scale'),
      ...(method === 'ai' ? ['AI model: ' + (choice ? choice.pick : '') + (aiModel === 'auto' ? ' (auto)' : '') + ' (' + fmt(modelMs / 1000, 1) + ' s)'] : [
      ...(result.fringes ? ['lattice fringes (strength ' + fmt(+$('texSens').value || 3, 2) + ' × grain)'] : result.textured ? ['textured support (score ' + fmt(result.textureScore, 2) + ', strength ' + fmt(+$('texSens').value || 3, 2) + ' × grain)'] : [
      ($('flatten').checked ? 'flattened (' + Math.round((+$('bgCell').value || A.autoBgCell(src.width, result.hEff) / scaleFactor)) + ' px cells)' : 'no flattening'),
      'threshold ' + result.threshold + ($('autoThr').checked ? ' (Otsu)' : ' (manual)')])]),
      result.comps.length + ' regions' + (result.splitCount ? ' (' + result.splitCount + ' from splits)' : ''),
      (scaleFactor > 1 ? 'upsampled ×' + scaleFactor.toFixed(2) : scaleFactor < 1 ? 'downsampled ×' + scaleFactor.toFixed(2) : 'native'),
      fmt(result.ms, 0) + ' ms',
      'zoom ' + Math.round(zoom * 100) + '%'
    ];
    if (truth) parts.push('synthetic truth: mean ' + fmt(truth.mean) + ' nm over ' + truth.n + ' particles');
    $('status').textContent = parts.join('   ·   ');
  }

  /* ---------- Zoom / pointer ---------- */
  function applyZoom() {
    const stage = $('stage');
    if (fitMode) {
      const aw = stage.clientWidth - 32, ah = stage.clientHeight - 32;
      zoom = Math.max(0.05, Math.min(aw / src.width, ah / src.height));
      if (!isFinite(zoom) || zoom <= 0) zoom = 1;
    }
    view.style.width = Math.round(src.width * zoom) + 'px';
    view.style.height = Math.round(src.height * zoom) + 'px';
    view.classList.toggle('pixelated', zoom >= 2);
    if (result) status();
  }
  function setZoom(z) { fitMode = false; zoom = Math.max(0.1, Math.min(16, z)); applyZoom(); }

  function compAt(ev) {
    const r = view.getBoundingClientRect();
    const x = (ev.clientX - r.left) * src.width / r.width, y = (ev.clientY - r.top) * src.height / r.height;
    const xi = Math.floor(x), yi = Math.floor(y);
    if (!result || xi < 0 || yi < 0 || xi >= src.width || yi >= result.hEff) return { x, y, c: null };
    const l = result.labels[yi * src.width + xi];
    return { x, y, c: l ? result.comps[l - 1] : null };
  }

  const NAMES = { ok: 'measured', cluster: 'likely cluster, excluded', edge: 'cut by edge, excluded', manual: 'excluded by you', small: 'below min. area', annot: 'scale bar or label, ignored' };
  view.addEventListener('mousemove', ev => {
    const { c } = compAt(ev), tip = $('tip');
    if (!c) { tip.hidden = true; return; }
    tip.textContent = 'd = ' + fmt(c.dNm) + ' nm · Feret ' + fmt(c.feretMaxNm) + ' × ' + fmt(c.feretMinNm) + ' nm · AR ' + fmt(c.ar, 2) + ' · solidity ' + fmt(c.solidity, 2) + ' · ' + NAMES[c.cls] + (c.edited ? ', ' + { added: 'drawn', split: 'split', merged: 'merged' }[c.edited] + ' by you' : c.kept ? ', kept by you' : '');
    tip.style.left = (ev.clientX + 14) + 'px'; tip.style.top = (ev.clientY + 14) + 'px'; tip.hidden = false;
  });
  view.addEventListener('mouseleave', () => { $('tip').hidden = true; });
  /* ---------- Hand edits ---------- */
  const TOOL_HINTS = {
    exclude: 'Exclude: click a measured particle to drop it, click again to bring it back. Click an orange cluster to count it as one particle.',
    add: 'Draw: drag around a particle the detection missed (or drew badly). Your outline replaces whatever was there.',
    split: 'Split: drag a line across touching particles to cut them apart. Each side is then measured on its own.',
    merge: 'Merge: click one piece of an over-split particle, then the other piece. They are measured as one particle.'
  };
  function setTool(t) {
    tool = t; drag = null; mergeFrom = null;
    $('tool').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === t)));
    view.className = view.className.replace(/\btool-\w+/g, '').trim() + ' tool-' + t;
    $('toolHint').textContent = TOOL_HINTS[t];
    if (result) draw();
  }
  function updateEditUi() {
    const n = k => edits.filter(e => e.t === k).length;
    $('editCount').textContent = 'Your edits: ' + n('add') + ' drawn, ' + n('split') + ' cuts, ' + n('merge') + ' merges, ' + included.length + ' clusters kept.';
    $('undoEdit').disabled = !history.length;
  }
  function remember() { history.push({ excluded: excluded.slice(), included: included.slice(), edits: edits.slice() }); if (history.length > 200) history.shift(); }
  function undo() {
    const h = history.pop(); if (!h) return;
    excluded = h.excluded; included = h.included; edits = h.edits; mergeFrom = null; drag = null; run();
  }
  // Remove the points in `list` that fall on region c (to undo an exclude / include by clicking again).
  const offRegion = (list, c) => list.filter(p => {
    const xi = Math.round(p.x), yi = Math.round(p.y);
    return !(yi >= 0 && yi < result.hEff && xi >= 0 && xi < src.width && result.labels[yi * src.width + xi] === c.id);
  });
  view.addEventListener('click', ev => {
    if (tool === 'exclude') {
      const { x, y, c } = compAt(ev); if (!c || c.cls === 'small' || c.cls === 'annot') return;
      if (c.cls === 'manual') { remember(); excluded = offRegion(excluded, c); }
      else if (c.cls === 'ok' && c.kept) { remember(); included = offRegion(included, c); }
      else if (c.cls === 'ok') { remember(); excluded.push({ x, y }); }
      else if (c.cls === 'cluster') { remember(); included.push({ x, y }); }
      else return;
      run();
    } else if (tool === 'merge') {
      const { x, y, c } = compAt(ev);
      if (!c || c.cls === 'small' || c.cls === 'annot') { mergeFrom = null; draw(); return; }
      if (!mergeFrom) { mergeFrom = { x, y, id: c.id }; draw(); status('Merge: now click the other piece (Esc to cancel).'); return; }
      if (c.id === mergeFrom.id) { mergeFrom = null; draw(); status(); return; }
      remember(); edits.push({ t: 'merge', a: [mergeFrom.x, mergeFrom.y], b: [x, y] }); mergeFrom = null; run();
    }
  });
  view.addEventListener('pointerdown', ev => {
    if (!result || (tool !== 'add' && tool !== 'split') || ev.button !== 0) return;
    const { x, y } = compAt(ev);
    drag = { pts: [[x, y]] }; view.setPointerCapture(ev.pointerId); ev.preventDefault();
  });
  view.addEventListener('pointermove', ev => {
    if (!drag) return;
    const { x, y } = compAt(ev), last = drag.pts[drag.pts.length - 1];
    if (tool === 'split') drag.pts = [drag.pts[0], [x, y]];
    else if (Math.hypot(x - last[0], y - last[1]) >= 0.75) drag.pts.push([x, y]);
    draw();
  });
  view.addEventListener('pointerup', () => {
    if (!drag) return;
    const P = drag.pts; drag = null;
    let len = 0; for (let i = 1; i < P.length; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    if (tool === 'add' && P.length >= 3 && len >= 6) { remember(); edits.push({ t: 'add', pts: P }); run(); }
    else if (tool === 'split' && len >= 3) { remember(); edits.push({ t: 'split', a: P[0], b: P[P.length - 1] }); run(); }
    else draw();
  });
  view.addEventListener('pointercancel', () => { drag = null; draw(); });
  $('tool').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) setTool(b.dataset.v); });
  $('undoEdit').addEventListener('click', undo);
  window.addEventListener('keydown', ev => {
    if (ev.target.closest && ev.target.closest('input, select, textarea')) return;
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && ev.key.toLowerCase() === 'z') { ev.preventDefault(); undo(); return; }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const k = { e: 'exclude', d: 'add', s: 'split', m: 'merge' }[ev.key.toLowerCase()];
    if (k) setTool(k);
    else if (ev.key === 'Escape') { drag = null; mergeFrom = null; if (result) { draw(); status(); } }
  });
  setTool('exclude');

  /* ---------- Exports ---------- */
  function download(blob, fname) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const base = () => (name || 'tallygrain').replace(/\.[^.]+$/, '');
  $('exportCsv').addEventListener('click', () => {
    if (!result) return;
    const how = method === 'ai' ? 'AI model (' + (choice ? choice.pick : '') + (aiModel === 'auto' ? ', auto' : '') + ')' : 'threshold ' + result.threshold;
    const stats = '# summary statistics use: ' + SIZE_NAMES[sizeMeasure][0] + '\n# n=' + summary.n + ', mean=' + fmt(summary.mean, 2) + ' nm, sd=' + fmt(summary.sd, 2) + ' nm, D10=' + fmt(summary.d10, 2) + ', D50=' + fmt(summary.d50, 2) + ', D90=' + fmt(summary.d90, 2) + '\n';
    const cols = p => [p.dNm.toFixed(2), p.feretMaxNm.toFixed(2), p.feretMinNm.toFixed(2), p.areaNm2.toFixed(1), p.ar.toFixed(3), p.cx.toFixed(1), p.cy.toFixed(1)];
    const hdr = 'eq_diameter_nm,feret_max_nm,feret_min_nm,area_nm2,aspect_ratio,x_px,y_px';
    if (scope === 'all') {
      const used = images.filter(e => e.scaled);
      const head = '# Tallygrain export, ' + used.length + ' images combined' + (used.length < images.length ? ' (' + (images.length - used.length) + ' without a scale left out)' : '') + '\n' +
        used.map(e => '# image ' + (images.indexOf(e) + 1) + ': ' + e.name.replace(/[\r\n]/g, ' ') + ', ' + (parseFloat(e.settings.barNm) / parseFloat(e.settings.barPx)).toFixed(4) + ' nm/px, ' + e.particles.length + ' particles').join('\n') + '\n' + stats;
      const rows = batchParticles().map((p, k) => [k + 1, p.img, '"' + p.imgName.replace(/"/g, '""') + '"', ...cols(p)].join(','));
      download(new Blob([head + 'id,image,image_name,' + hdr + '\n' + rows.join('\n') + '\n'], { type: 'text/csv' }), 'tallygrain_batch_particles.csv');
      return;
    }
    const s = nmPerPx() * scaleFactor;
    const rows = result.comps.filter(c => c.cls === 'ok').map((c, k) => [k + 1, ...cols({ ...c, cx: c.cx / scaleFactor, cy: c.cy / scaleFactor })].join(','));
    const head = '# Tallygrain export, image: ' + name + ', scale: ' + s.toFixed(4) + ' nm/px, method: ' + how + '\n' + stats;
    download(new Blob([head + 'id,' + hdr + '\n' + rows.join('\n') + '\n'], { type: 'text/csv' }), base() + '_particles.csv');
  });
  $('exportPng').addEventListener('click', () => {
    if (!summary) return;
    const c = document.createElement('canvas'); drawHist(c);
    c.toBlob(b => b && download(b, (scope === 'all' ? 'tallygrain_batch' : base()) + '_histogram.png'), 'image/png');
  });

  /* ---------- Controls ---------- */
  $('detectScale').addEventListener('click', () => detectScale());
  $('aiModel').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; setAiModel(b.dataset.v); run(); });
  $('method').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; setMethod(b.dataset.v); run(); });
  function setPolarity(isBright) {
    if (isBright !== bright) probFor = null;  // the AI model choice depends on it
    bright = isBright;
    $('polarity').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String((b.dataset.v === 'bright') === isBright)));
  }
  $('polarity').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; setPolarity(b.dataset.v === 'bright'); $('polAuto').textContent = ''; run(); });
  function setTexture(m) {
    texture = m;
    $('texture').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === m)));
  }
  function setFringes(m) {
    fringes = m;
    $('fringes').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === m)));
  }
  function setSizeMeasure(m) {
    sizeMeasure = m;
    $('sizeMeasure').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === m)));
    $('histTitle').textContent = SIZE_NAMES[m][0];
    $('sizeHint').textContent = SIZE_HINTS[m];
  }
  $('sizeMeasure').addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return; setSizeMeasure(b.dataset.v);
    if (result) { refreshSummary(); renderStats(); drawHist(); renderBatch(); }
  });
  setSizeMeasure('eq');
  $('fringes').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; setFringes(b.dataset.v); run(); });
  $('texture').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; setTexture(b.dataset.v); run(); });
  $('autoThr').addEventListener('change', () => { $('thr').disabled = $('autoThr').checked; run(); });
  $('thr').addEventListener('input', () => { $('thrVal').textContent = $('thr').value; schedule(); });
  ['barNm', 'barPx', 'minArea', 'elong', 'solid', 'crop', 'splitStrength', 'bgCell', 'texSens'].forEach(id => $(id).addEventListener('input', schedule));
  $('showOverlay').addEventListener('change', draw);
  $('flatten').addEventListener('change', () => { $('bgCell').disabled = !$('flatten').checked; run(); });
  $('split').addEventListener('change', () => { $('splitStrength').disabled = !$('split').checked; run(); });
  $('clearManual').addEventListener('click', () => {
    if (!excluded.length && !included.length && !edits.length) return;
    remember(); excluded = []; included = []; edits = []; mergeFrom = null; run();
  });
  $('zoomIn').addEventListener('click', () => setZoom(zoom * 1.25));
  $('zoomOut').addEventListener('click', () => setZoom(zoom / 1.25));
  $('zoomFit').addEventListener('click', () => { fitMode = true; applyZoom(); });
  $('table').addEventListener('click', ev => {
    const tr = ev.target.closest('tr[data-id]'); if (!tr) return;
    selected = +tr.dataset.id === selected ? 0 : +tr.dataset.id;
    draw(); renderTable();
  });
  $('file').addEventListener('change', ev => { const f = [...ev.target.files]; ev.target.value = ''; loadFiles(f); });
  $('scope').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) setScope(b.dataset.v); });
  $('batchList').addEventListener('click', ev => {
    const x = ev.target.closest('[data-x]'); if (x) { removeEntry(+x.dataset.x); return; }
    const li = ev.target.closest('li[data-k]'); if (li && !loading) openEntry(images[+li.dataset.k]);
  });
  $('settingsAll').addEventListener('click', settingsToAll);
  $('clearBatch').addEventListener('click', () => { if (loading) return; images = []; cur = null; loadSample('gold'); renderBatch(); });
  $('sample').innerHTML = '<option value="" disabled>Load a sample…</option>' + SAMPLES.map(s => '<option value="' + s.id + '">' + s.label + '</option>').join('');
  $('sample').addEventListener('change', ev => loadSample(ev.target.value));

  const stage = $('stage');
  ['dragenter', 'dragover'].forEach(t => stage.addEventListener(t, ev => { ev.preventDefault(); $('drop').hidden = false; }));
  ['dragleave', 'drop'].forEach(t => stage.addEventListener(t, ev => { ev.preventDefault(); if (t === 'dragleave' && stage.contains(ev.relatedTarget)) return; $('drop').hidden = true; }));
  stage.addEventListener('drop', ev => { if (ev.dataTransfer.files.length) loadFiles(ev.dataTransfer.files); });
  window.addEventListener('paste', ev => { const f = [...(ev.clipboardData?.files || [])]; if (f.length) loadFiles(f); });

  let timer = 0;
  function schedule() { clearTimeout(timer); timer = setTimeout(run, 120); }
  window.addEventListener('resize', () => { if (fitMode) applyZoom(); drawHist(); });
  // Light / dark mode toggle. Without a saved choice the page follows the system setting.
  $('themeToggle').addEventListener('click', () => {
    const root = document.documentElement;
    const isDark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = isDark ? 'light' : 'dark';
    try { localStorage.setItem('tallygrain-theme', root.dataset.theme); } catch (e) {}
    drawHist();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => drawHist());

  // Start on a real micrograph when served over http, synthetic otherwise (file:// blocks pixel reads).
  loadSample(location.protocol === 'file:' ? 'synthetic' : 'gold');
})();
