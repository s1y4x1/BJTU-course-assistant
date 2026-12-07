(function initBjtuEcardCaptcha(global) {
  'use strict';

  // 一卡通验证码识别：ddddocr 通用模型（MIT，ONNX，约 13 MB，首次使用时下载）。
  // 识别结果只用于填充输入框，最终是否登录仍由用户确认。
  const MODEL_URLS = [
    'https://cdn.jsdelivr.net/gh/sml2h3/ddddocr@master/ddddocr/common_old.onnx',
    'https://raw.githubusercontent.com/sml2h3/ddddocr/master/ddddocr/common_old.onnx'
  ];
  const MODEL_SIZE = 13606051;
  const DB_NAME = 'BJTUCA-EcardCaptcha';
  const STORE_NAME = 'assets';
  const MODEL_KEY = 'ddddocr-common-old.onnx';
  const ORT_VERSION = '1.16.3';
  const CHARSET = global.BJTU_ECARD_CAPTCHA_CHARSET || [];

  let sessionPromise = null;
  let ortPromise = null;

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

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('无法打开一卡通验证码模型数据库'));
    });
  }

  async function readModel() {
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readonly');
        const request = transaction.objectStore(STORE_NAME).get(MODEL_KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('读取验证码模型失败'));
      });
    } finally {
      db.close();
    }
  }

  async function writeModel(blob) {
    const db = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        transaction.objectStore(STORE_NAME).put(blob, MODEL_KEY);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error('保存验证码模型失败'));
        transaction.onabort = () => reject(transaction.error || new Error('保存验证码模型已中止'));
      });
    } finally {
      db.close();
    }
  }

  async function deleteModel() {
    sessionPromise = null;
    const db = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        transaction.objectStore(STORE_NAME).delete(MODEL_KEY);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error('删除验证码模型失败'));
      });
    } finally {
      db.close();
    }
  }

  async function hasModel() {
    try {
      return !!(await readModel());
    } catch {
      return false;
    }
  }

  async function downloadModel(onProgress) {
    let response = null;
    let lastError = null;
    for (const url of MODEL_URLS) {
      try {
        const attempt = await fetch(url, {
          cache: 'no-store',
          credentials: 'omit',
          signal: AbortSignal.timeout(180000)
        });
        if (attempt.ok) {
          response = attempt;
          break;
        }
        lastError = new Error(`验证码模型下载失败（HTTP ${attempt.status}）`);
      } catch (error) {
        lastError = error;
      }
    }
    if (!response) throw lastError || new Error('验证码模型下载失败');
    const total = Number(response.headers.get('content-length')) || MODEL_SIZE;
    const chunks = [];
    let loaded = 0;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.({ loaded, total });
      }
    } else {
      const buffer = await response.arrayBuffer();
      chunks.push(new Uint8Array(buffer));
      loaded = buffer.byteLength;
      onProgress?.({ loaded, total });
    }
    const blob = new Blob(chunks, { type: 'application/octet-stream' });
    await writeModel(blob);
    return blob;
  }

  async function ensureOrt() {
    if (!ortPromise) {
      ortPromise = (async () => {
        if (!global.ort) await ensureScript('modules/ecard/vendor/ort.min.js');
        if (!global.ort) throw new Error('ONNX Runtime 未加载');
        global.ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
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
