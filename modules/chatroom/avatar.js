/* Chat avatar helpers. Keeps avatar values small and safe before they are
 * stored in settings or synced to peers, and provides the local crop editor. */
(function (global) {
  'use strict';

  const AVATAR_MAX = 32 * 1024;
  const AVATAR_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
  const STAGE = 220;
  const MAX_ZOOM = 4;

  function safeAvatar(value) {
    return typeof value === 'string' && value.length <= AVATAR_MAX && AVATAR_PATTERN.test(value) ? value : '';
  }

  function image(value, alt = '') {
    const src = safeAvatar(value);
    if (!src) return null;
    const img = document.createElement('img');
    img.className = 'chat-avatar-image';
    img.src = src;
    img.alt = alt;
    img.decoding = 'async';
    return img;
  }

  function createEditor({ current = '', fallback = '👤', onApply, onRemove } = {}) {
    let saved = safeAvatar(current);
    let objectUrl = '';
    let source = null;
    let zoom = 1, baseScale = 1, offsetX = 0, offsetY = 0;
    let drag = null, busy = false;

    const root = document.createElement('div');
    root.className = 'avatar-editor';

    const summary = document.createElement('div');
    summary.className = 'avatar-editor-summary';
    const preview = document.createElement('span');
    preview.className = 'avatar-editor-preview';
    preview.setAttribute('aria-label', '当前头像');
    const actions = document.createElement('div');
    actions.className = 'avatar-editor-actions';
    const title = document.createElement('span');
    title.className = 'editor-info';
    title.textContent = '头像';
    const buttons = document.createElement('div');
    buttons.className = 'actions';
    const pick = document.createElement('button');
    pick.type = 'button'; pick.className = 'secondary'; pick.textContent = '选择图片';
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'secondary'; remove.textContent = '移除头像';
    const hint = document.createElement('span');
    hint.className = 'editor-info';
    hint.textContent = '支持缩放、拖动裁剪，头像会保存为小尺寸图片。';
    buttons.append(pick, remove);
    actions.append(title, buttons, hint);
    summary.append(preview, actions);

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.hidden = true;

    const error = document.createElement('p');
    error.className = 'avatar-editor-error';
    error.setAttribute('role', 'alert');
    error.hidden = true;

    const cropper = document.createElement('div');
    cropper.className = 'avatar-cropper';
    cropper.hidden = true;
    const stage = document.createElement('div');
    stage.className = 'avatar-crop-stage';
    stage.tabIndex = 0;
    stage.setAttribute('role', 'application');
    stage.setAttribute('aria-label', '头像裁剪区域，拖动或使用方向键调整位置');
    const canvas = document.createElement('canvas');
    canvas.width = STAGE; canvas.height = STAGE;
    stage.append(canvas);
    const zoomLabel = document.createElement('label');
    zoomLabel.className = 'avatar-zoom-label';
    const zoomText = document.createElement('span');
    zoomText.textContent = '缩放';
    const zoomInput = document.createElement('input');
    zoomInput.type = 'range';
    zoomInput.min = '1'; zoomInput.max = String(MAX_ZOOM); zoomInput.step = '0.01'; zoomInput.value = '1';
    zoomInput.setAttribute('aria-label', '头像缩放');
    zoomLabel.append(zoomText, zoomInput);
    const cropButtons = document.createElement('div');
    cropButtons.className = 'actions';
    const reset = document.createElement('button');
    reset.type = 'button'; reset.className = 'secondary'; reset.textContent = '重置';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'secondary'; cancel.textContent = '取消';
    const apply = document.createElement('button');
    apply.type = 'button'; apply.textContent = '应用头像';
    cropButtons.append(reset, cancel, apply);
    cropper.append(stage, zoomLabel, cropButtons);
    root.append(summary, error, cropper, fileInput);

    function setError(message = '') {
      error.textContent = message;
      error.hidden = !message;
    }

    function updatePreview() {
      preview.replaceChildren();
      const img = image(saved, '当前头像');
      if (img) preview.append(img);
      else preview.textContent = fallback;
    }

    function refreshButtons() {
      pick.disabled = busy;
      remove.disabled = busy || !saved;
      reset.disabled = cancel.disabled = apply.disabled = zoomInput.disabled = busy || !source;
    }

    function clampOffsets() {
      if (!source) return;
      const width = source.naturalWidth * baseScale * zoom;
      const height = source.naturalHeight * baseScale * zoom;
      offsetX = Math.min(0, Math.max(STAGE - width, offsetX));
      offsetY = Math.min(0, Math.max(STAGE - height, offsetY));
    }

    function resetOffsets() {
      if (!source) return;
      offsetX = (STAGE - source.naturalWidth * baseScale * zoom) / 2;
      offsetY = (STAGE - source.naturalHeight * baseScale * zoom) / 2;
    }

    function paint() {
      const context = canvas.getContext('2d');
      if (!context) return;
      context.clearRect(0, 0, STAGE, STAGE);
      if (!source) return;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, offsetX, offsetY,
        source.naturalWidth * baseScale * zoom, source.naturalHeight * baseScale * zoom);
    }

    function closeCropper() {
      cropper.hidden = true;
      drag = null;
      source = null;
      zoom = 1; zoomInput.value = '1';
      if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = ''; }
      refreshButtons();
    }

    function encodeAvatar() {
      if (!source) throw new Error('请先选择图片。');
      const width = source.naturalWidth * baseScale * zoom;
      const height = source.naturalHeight * baseScale * zoom;
      for (const size of [160, 128, 96]) {
        const out = document.createElement('canvas');
        out.width = out.height = size;
        const context = out.getContext('2d');
        if (!context) continue;
        const ratio = size / STAGE;
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(source, offsetX * ratio, offsetY * ratio, width * ratio, height * ratio);
        for (const type of ['image/webp', 'image/jpeg']) {
          for (const quality of [0.86, 0.72, 0.58, 0.44, 0.32]) {
            let url = '';
            try { url = out.toDataURL(type, quality); } catch { continue; }
            const value = safeAvatar(url);
            if (value) return value;
          }
        }
      }
      throw new Error('头像图片过大，请选择更简单的图片。');
    }

    function loadFile(file) {
      setError('');
      if (!file || !/^image\//i.test(file.type || '')) {
        setError('请选择有效的图片文件。');
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        setError('图片文件不能超过 20 MB。');
        return;
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(file);
      const next = new Image();
      next.onload = () => {
        if (!next.naturalWidth || !next.naturalHeight) {
          setError('无法读取该图片的尺寸。');
          closeCropper();
          return;
        }
        source = next;
        baseScale = Math.max(STAGE / source.naturalWidth, STAGE / source.naturalHeight);
        zoom = 1; zoomInput.value = '1';
        resetOffsets();
        cropper.hidden = false;
        refreshButtons();
        paint();
        apply.focus({ preventScroll: true });
      };
      next.onerror = () => {
        setError('无法读取该图片，请尝试其他格式。');
        closeCropper();
      };
      next.src = objectUrl;
    }

    pick.addEventListener('click', () => { setError(''); fileInput.click(); });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      loadFile(file);
    });

    remove.addEventListener('click', async () => {
      if (busy || !saved) return;
      setError(''); busy = true; refreshButtons();
      try {
        await onRemove?.();
        saved = '';
        updatePreview();
        closeCropper();
      } catch (failure) {
        setError(failure?.message || '移除头像失败。');
      } finally {
        busy = false; refreshButtons();
      }
    });

    zoomInput.addEventListener('input', () => {
      if (!source) return;
      const nextZoom = Math.min(MAX_ZOOM, Math.max(1, Number(zoomInput.value) || 1));
      const oldWidth = source.naturalWidth * baseScale * zoom;
      const newWidth = source.naturalWidth * baseScale * nextZoom;
      const ratio = oldWidth ? newWidth / oldWidth : 1;
      offsetX = STAGE / 2 - (STAGE / 2 - offsetX) * ratio;
      offsetY = STAGE / 2 - (STAGE / 2 - offsetY) * ratio;
      zoom = nextZoom;
      clampOffsets();
      paint();
    });

    reset.addEventListener('click', () => {
      if (!source) return;
      zoom = 1; zoomInput.value = '1';
      resetOffsets(); paint();
    });
    cancel.addEventListener('click', () => { setError(''); closeCropper(); });

    apply.addEventListener('click', async () => {
      if (busy || !source) return;
      let value;
      try { value = encodeAvatar(); }
      catch (failure) { setError(failure?.message || '无法生成头像。'); return; }
      setError(''); busy = true; refreshButtons();
      try {
        await onApply?.(value);
        saved = value;
        updatePreview();
        closeCropper();
      } catch (failure) {
        setError(failure?.message || '保存头像失败。');
      } finally {
        busy = false; refreshButtons();
      }
    });

    stage.addEventListener('pointerdown', event => {
      if (!source || busy || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.preventDefault();
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, offsetX, offsetY };
      try { stage.setPointerCapture(event.pointerId); } catch {}
    });
    stage.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId || !source) return;
      const rect = stage.getBoundingClientRect();
      const scale = STAGE / (rect.width || STAGE);
      offsetX = drag.offsetX + (event.clientX - drag.x) * scale;
      offsetY = drag.offsetY + (event.clientY - drag.y) * scale;
      clampOffsets();
      paint();
    });
    const stopDrag = event => {
      if (!drag || drag.id !== event.pointerId) return;
      drag = null;
      try { stage.releasePointerCapture(event.pointerId); } catch {}
    };
    stage.addEventListener('pointerup', stopDrag);
    stage.addEventListener('pointercancel', stopDrag);
    stage.addEventListener('keydown', event => {
      if (!source || busy) return;
      const step = event.shiftKey ? 20 : 5;
      const delta = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
      if (!delta) return;
      event.preventDefault();
      offsetX += delta[0]; offsetY += delta[1];
      clampOffsets(); paint();
    });

    updatePreview();
    refreshButtons();
    return root;
  }

  global.BjtuChatroomAvatar = Object.freeze({ AVATAR_MAX, safeAvatar, image, createEditor });
})(globalThis);
