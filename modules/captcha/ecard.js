(function initBjtuEcardCaptcha(global) {
  'use strict';

  // 一卡通验证码识别：ddddocr 通用模型（MIT，ONNX，约 13 MB，首次使用时下载）。
  // 识别结果只用于填充输入框，最终是否登录仍由用户确认。
  const MODEL_URLS = [
    'https://cdn.jsdelivr.net/gh/sml2h3/ddddocr@master/ddddocr/common_old.onnx',
    'https://raw.githubusercontent.com/sml2h3/ddddocr/master/ddddocr/common_old.onnx'
  ];
  const MODEL_SIZE = 13606051;
  const DB_NAME = 'BJTUCA-Captcha';
  const STORE_NAME = 'assets';
  const MODEL_KEY = 'ddddocr-common-old.onnx';
  const ORT_WASM_KEY = 'ort-wasm-simd.wasm';
  const ORT_WASM_SIZE = 10912730;
  const ORT_WASM_SHA256 = '8A9CEB098C19F181C72C3BEB9E00E718D3A1DE139D11EB3E3589C5B557CDD78F';
  const ORT_WASM_URLS = [
    'https://github.com/hyskr/bjtu-mis-helper/raw/refs/heads/main/public/onnxruntime/ort-wasm-simd.wasm',
    'https://s1y4x1.github.io/assets/ort-wasm-simd.wasm',
    'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.16.3/dist/ort-wasm-simd.wasm'
  ];
  const CHARSET = global.BJTU_ECARD_CAPTCHA_CHARSET || [];

  let sessionPromise = null;
  let ortPromise = null;
  let ortWasmUrlPromise = null;

  function ensureScript(path) {
    const url = chrome.runtime.getURL(path);
    if (Array.from(document.scripts).some((script) => script.src === url)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`脚本加载失败：${path}`));
      (document.head || document.documentElement).appendChild(script);
    });
  }

  const assets = global.BjtuAssetStore.create({storageLabel:'一卡通验证码模型',downloadLabel:'一卡通验证码模型'});
  const readModel = () => assets.readStoreValue(DB_NAME, STORE_NAME, MODEL_KEY);
  const writeModel = blob => assets.writeStoreValue(DB_NAME, STORE_NAME, MODEL_KEY, blob);
  async function deleteModel() {
    const previous = sessionPromise;
    sessionPromise = null;
    await assets.deleteStoreValue(DB_NAME, STORE_NAME, MODEL_KEY);
    if (previous) await previous.then(session => session.release?.()).catch(() => {});
  }
  async function hasModel() { return !!(await readModel()); }

  async function downloadModel(onProgress, {signal} = {}) {
    for (const [index, url] of MODEL_URLS.entries()) {
      try {
        const bytes = await assets.fetchBytes(url, onProgress, {
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180000)]) : AbortSignal.timeout(180000),
          expectedSize: MODEL_SIZE
        });
        signal?.throwIfAborted();
        if (bytes.byteLength !== MODEL_SIZE) throw new Error('一卡通验证码模型大小不符');
        const blob = new Blob([bytes], {type:'application/octet-stream'});
        await writeModel(blob);
        sessionPromise = null;
        return blob;
      } catch (error) {
        if (signal?.aborted || index === MODEL_URLS.length - 1) throw error;
      }
    }
  }

  async function readOrtWasm() {
    const record = await assets.readStoreValue(DB_NAME, STORE_NAME, ORT_WASM_KEY);
    const blob = record instanceof Blob ? record : record?.blob instanceof Blob ? record.blob : null;
    if (record?.sha256 && record.sha256 !== ORT_WASM_SHA256) return null;
    return blob && blob.size === ORT_WASM_SIZE ? blob : null;
  }

  async function downloadOrtWasm() {
    let lastError = null;
    for (const url of ORT_WASM_URLS) {
      try {
        const bytes = await assets.fetchBytes(url, undefined, {
          expectedSize: ORT_WASM_SIZE,
          signal: AbortSignal.timeout(180000)
        });
        await assets.validateAsset(bytes, { size: ORT_WASM_SIZE, sha256: ORT_WASM_SHA256 }, 'ONNX Runtime 后端');
        const blob = new Blob([bytes], { type: 'application/octet-stream' });
        await assets.writeStoreValue(DB_NAME, STORE_NAME, ORT_WASM_KEY, {
          key: ORT_WASM_KEY,
          sourceUrl: url,
          downloadedAt: Date.now(),
          size: bytes.byteLength,
          sha256: ORT_WASM_SHA256,
          blob
        });
        return blob;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('ONNX Runtime 后端下载失败');
  }

  function ensureOrtWasmUrl() {
    if (!ortWasmUrlPromise) {
      ortWasmUrlPromise = (async () => {
        const blob = await readOrtWasm() || await downloadOrtWasm();
        return URL.createObjectURL(blob);
      })().catch((error) => {
        ortWasmUrlPromise = null;
        throw error;
      });
    }
    return ortWasmUrlPromise;
  }

  async function ensureOrt() {
    if (!ortPromise) {
      ortPromise = (async () => {
        if (!global.ort) await ensureScript('modules/captcha/vendor/ort.min.js');
        if (!global.ort) throw new Error('ONNX Runtime 未加载');
        const wasmUrl = await ensureOrtWasmUrl();
        global.ort.env.wasm.wasmPaths = { [ORT_WASM_KEY]: wasmUrl };
        global.ort.env.wasm.numThreads = 1;
        return global.ort;
      })().catch((error) => {
        ortPromise = null;
        throw error;
      });
    }
    return ortPromise;
  }

  async function getSession() {
    if (!sessionPromise) {
      sessionPromise = (async () => {
        const ort = await ensureOrt();
        const blob = await readModel();
        if (!blob) throw new Error('验证码识别模型未下载');
        return ort.InferenceSession.create(new Uint8Array(await blob.arrayBuffer()), {
          executionProviders: ['wasm']
        });
      })().catch((error) => {
        sessionPromise = null;
        throw error;
      });
    }
    return sessionPromise;
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('验证码图片加载失败'));
      image.src = String(url || '');
    });
  }

  async function recognize(imageUrl) {
    const [ort, session] = await Promise.all([ensureOrt(), getSession()]);
    const image = await loadImage(imageUrl);
    const height = 64;
    const width = Math.max(1, Math.round(image.width * height / image.height));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建验证码画布');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    const input = new Float32Array(width * height);
    for (let index = 0; index < width * height; index += 1) {
      const base = index * 4;
      input[index] = (pixels[base] * 0.299 + pixels[base + 1] * 0.587 + pixels[base + 2] * 0.114) / 255;
    }
    const tensor = new ort.Tensor('float32', input, [1, 1, height, width]);
    const feeds = {};
    feeds[session.inputNames[0]] = tensor;
    const outputMap = await session.run(feeds);
    const output = outputMap[session.outputNames[0]];
    const dims = output.dims;
    const data = output.data;
    const classes = dims[dims.length - 1];
    const steps = dims.length === 3 ? (dims[1] === 1 ? dims[0] : dims[1]) : 1;
    let previous = 0;
    let text = '';
    for (let step = 0; step < steps; step += 1) {
      const offset = step * classes;
      let best = 0;
      let bestValue = -Infinity;
      for (let index = 0; index < classes; index += 1) {
        const value = data[offset + index];
        if (value > bestValue) {
          bestValue = value;
          best = index;
        }
      }
      if (best !== previous && best !== 0) text += CHARSET[best] || '';
      previous = best;
    }
    return String(text || '').trim();
  }

  global.BjtuEcardCaptcha = Object.freeze({
    MODEL_SIZE,
    hasModel,
    downloadModel,
    deleteModel,
    recognize
  });
})(globalThis);
