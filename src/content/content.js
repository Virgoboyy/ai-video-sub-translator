(() => {
  if (window.__AI_SUB_TRANSLATOR_LOADED__) return;
  window.__AI_SUB_TRANSLATOR_LOADED__ = true;

  const DEFAULT_SETTINGS = {
    mode: 'auto_soft', // 'auto_soft' | 'pick_element' | 'hardsub_region'
    sourceLang: 'auto',
    provider: 'gemini',
    geminiApiKey: '',
    geminiModel: 'gemini-3.5-flash',
    openaiApiKey: '',
    openaiBaseUrl: 'https://api.openai.com/v1',
    openaiModel: 'gpt-4o-mini',
    showOriginal: true,
    hideOriginalSiteSub: false,
    autoEnableHosts: [],
    fontSize: 20,
    bgOpacity: 0.78,
    viColor: '#ffffff',
    origColor: '#cbd5e1',
    scanIntervalMs: 1200,
    style: 'natural'
  };

  const SITE_SUBTITLE_SELECTORS = [
    '.ytp-caption-window-container .captions-text',
    '.caption-window .captions-text',
    '.bpx-player-subtitle-panel-text',
    '.bilibili-player-video-subtitle',
    '.player-timedtext-text-container',
    '[data-purpose="captions-cue-text"]',
    '.rc-CaptionsTrack',
    '.vp-captions',
    '.vjs-text-track-display',
    '.plyr__captions',
    '.jw-captions',
    '.dplayer-subtitle',
    '.art-subtitle'
  ];

  // Runtime state
  let settings = { ...DEFAULT_SETTINGS };
  let tabEnabled = false;
  let initialAutoCheckDone = false;

  let shadowHost = null;
  let shadowRoot = null;
  let overlayBox = null;
  let viEl = null;
  let origEl = null;
  let statusEl = null;
  let regionOutlineEl = null;

  // Softsub state
  let softObserver = null;
  let softPollTimer = null;
  let pickedElement = null;
  let pickedSelector = '';
  let lastSoftText = '';
  let softDebounceTimer = null;
  let emptyClearTimer = null;
  let hasActiveError = false;
  let translateSeq = 0;
  const hiddenSubNodes = new Map(); // node -> { opacity, priority }

  // TextTrack hooks
  const hookedVideos = new WeakSet();

  // Hardsub region state
  let hardsubRect = null; // { x, y, width, height } in viewport CSS px
  let hardsubVideoBinding = null; // { video, nx, ny, nw, nh }
  let hardsubTimer = null;
  let hardsubBusy = false;
  let prevGraySample = null;
  let lastHardsubOrig = '';
  let hardsubBackoffUntil = 0;
  let hardsubErrorCount = 0;
  let lastScannedVideoTime = null;

  // Picker state
  let activePickerCleanup = null;

  // Dragging state
  let overlayPos = null; // { left, top }

  // =========================================================
  // Shadow DOM Overlay UI
  // =========================================================
  function getOverlayStyles() {
    return `
      :host {
        all: initial;
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 2147483647;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      }
      .sub-box {
        position: fixed;
        left: 50%;
        bottom: 68px;
        transform: translateX(-50%);
        max-width: min(82vw, 960px);
        min-width: 180px;
        padding: 10px 18px 12px;
        border-radius: 12px;
        background: rgba(10, 14, 23, var(--bg-opacity, 0.78));
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
        text-align: center;
        pointer-events: auto;
        cursor: grab;
        user-select: text;
        transition: opacity 0.18s ease, box-shadow 0.18s ease;
      }
      .sub-box.dragging {
        cursor: grabbing;
        box-shadow: 0 14px 38px rgba(0, 0, 0, 0.65);
        user-select: none;
      }
      .sub-box.hidden {
        display: none;
      }
      .sub-toolbar {
        position: absolute;
        top: -30px;
        right: 6px;
        display: flex;
        gap: 4px;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.15s ease;
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 8px;
        padding: 3px 5px;
      }
      .sub-box:hover .sub-toolbar,
      .sub-toolbar:hover {
        opacity: 1;
        pointer-events: auto;
      }
      .tb-btn {
        background: transparent;
        border: none;
        color: #e2e8f0;
        font-size: 11px;
        padding: 2px 6px;
        border-radius: 5px;
        cursor: pointer;
        white-space: nowrap;
      }
      .tb-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #fff;
      }
      .sub-vi {
        color: var(--vi-color, #ffffff);
        font-size: var(--font-size, 20px);
        font-weight: 600;
        line-height: 1.4;
        text-shadow: 0 1px 4px rgba(0, 0, 0, 0.85);
        word-break: break-word;
      }
      .sub-orig {
        margin-top: 4px;
        color: var(--orig-color, #cbd5e1);
        font-size: calc(var(--font-size, 20px) * 0.72);
        font-weight: 400;
        line-height: 1.35;
        text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
        word-break: break-word;
      }
      .sub-orig.hidden {
        display: none;
      }
      .sub-status {
        margin-top: 4px;
        font-size: 11px;
        color: #93c5fd;
        letter-spacing: 0.2px;
      }
      .sub-status.error {
        color: #fca5a5;
      }
      .sub-status.hidden {
        display: none;
      }
      .region-outline {
        position: fixed;
        border: 2px dashed rgba(56, 189, 248, 0.85);
        background: rgba(56, 189, 248, 0.06);
        border-radius: 6px;
        pointer-events: none;
        display: none;
        box-sizing: border-box;
      }
      .region-outline.visible {
        display: block;
      }
    `;
  }

  function ensureOverlay() {
    if (!shadowHost) {
      shadowHost = document.createElement('div');
      shadowHost.id = 'ai-sub-translator-host';
      shadowRoot = shadowHost.attachShadow({ mode: 'open' });

      const style = document.createElement('style');
      style.textContent = getOverlayStyles();
      shadowRoot.appendChild(style);

      regionOutlineEl = document.createElement('div');
      regionOutlineEl.className = 'region-outline';
      shadowRoot.appendChild(regionOutlineEl);

      overlayBox = document.createElement('div');
      overlayBox.className = 'sub-box hidden';

      const toolbar = document.createElement('div');
      toolbar.className = 'sub-toolbar';
      toolbar.innerHTML = `
        <button class="tb-btn" data-action="pick-element" title="Chọn phần tử phụ đề (Softsub)">Chọn chữ</button>
        <button class="tb-btn" data-action="pick-region" title="Khoanh vùng phụ đề cứng (Hardsub OCR)">Khoanh vùng</button>
        <button class="tb-btn" data-action="toggle-orig" title="Ẩn/hiện phụ đề gốc">Song ngữ</button>
        <button class="tb-btn" data-action="disable" title="Tắt dịch phụ đề trên tab này">✕</button>
      `;
      toolbar.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        e.stopPropagation();
        const act = btn.dataset.action;
        if (act === 'pick-element') startElementPicker();
        else if (act === 'pick-region') startRegionPicker();
        else if (act === 'toggle-orig') {
          settings.showOriginal = !settings.showOriginal;
          chrome.storage.local.set({ showOriginal: settings.showOriginal });
          applyOverlayStyle();
        } else if (act === 'disable') {
          setTabEnabled(false);
        }
      });

      viEl = document.createElement('div');
      viEl.className = 'sub-vi';

      origEl = document.createElement('div');
      origEl.className = 'sub-orig';

      statusEl = document.createElement('div');
      statusEl.className = 'sub-status hidden';

      overlayBox.appendChild(toolbar);
      overlayBox.appendChild(viEl);
      overlayBox.appendChild(origEl);
      overlayBox.appendChild(statusEl);
      shadowRoot.appendChild(overlayBox);

      setupDragging(overlayBox);
    }

    const mountTarget = document.fullscreenElement || document.documentElement;
    if (shadowHost.parentNode !== mountTarget) {
      mountTarget.appendChild(shadowHost);
    }
    applyOverlayStyle();
  }

  function applyOverlayStyle() {
    if (!overlayBox) return;
    overlayBox.style.setProperty('--font-size', `${settings.fontSize || 20}px`);
    overlayBox.style.setProperty('--bg-opacity', String(settings.bgOpacity ?? 0.78));
    overlayBox.style.setProperty('--vi-color', settings.viColor || '#ffffff');
    overlayBox.style.setProperty('--orig-color', settings.origColor || '#cbd5e1');
    if (origEl) {
      origEl.classList.toggle('hidden', !settings.showOriginal || !origEl.textContent);
    }
    if (!settings.hideOriginalSiteSub) {
      restoreHiddenSiteSubNodes();
    }
  }

  function setupDragging(box) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let initLeft = 0;
    let initTop = 0;

    box.addEventListener('mousedown', (e) => {
      if (e.target.closest('.sub-toolbar')) return;
      if (e.button !== 0) return;
      dragging = true;
      box.classList.add('dragging');
      const rect = box.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      initLeft = rect.left;
      initTop = rect.top;
      box.style.transform = 'none';
      box.style.bottom = 'auto';
      box.style.left = `${initLeft}px`;
      box.style.top = `${initTop}px`;
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const nextLeft = Math.max(8, Math.min(window.innerWidth - 100, initLeft + dx));
      const nextTop = Math.max(8, Math.min(window.innerHeight - 50, initTop + dy));
      box.style.left = `${nextLeft}px`;
      box.style.top = `${nextTop}px`;
      overlayPos = { left: nextLeft, top: nextTop };
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      box.classList.remove('dragging');
    });
  }

  function showSubtitle(vi, orig = '', statusMsg = '', isError = false) {
    ensureOverlay();
    overlayBox.classList.remove('hidden');

    if (overlayPos) {
      overlayBox.style.transform = 'none';
      overlayBox.style.bottom = 'auto';
      overlayBox.style.left = `${overlayPos.left}px`;
      overlayBox.style.top = `${overlayPos.top}px`;
    }

    hasActiveError = Boolean(isError);
    viEl.textContent = vi || '';
    origEl.textContent = orig || '';
    origEl.classList.toggle('hidden', !settings.showOriginal || !orig);

    if (statusMsg) {
      statusEl.textContent = statusMsg;
      statusEl.className = isError ? 'sub-status error' : 'sub-status';
    } else {
      statusEl.textContent = '';
      statusEl.className = 'sub-status hidden';
    }
  }

  function hideOverlayBox() {
    if (overlayBox) overlayBox.classList.add('hidden');
  }

  function hideOverlay() {
    hideOverlayBox();
    if (regionOutlineEl) regionOutlineEl.classList.remove('visible');
  }

  function flashRegionOutline(rect, durationMs = 2000) {
    ensureOverlay();
    regionOutlineEl.style.left = `${rect.x}px`;
    regionOutlineEl.style.top = `${rect.y}px`;
    regionOutlineEl.style.width = `${rect.width}px`;
    regionOutlineEl.style.height = `${rect.height}px`;
    regionOutlineEl.classList.add('visible');
    if (durationMs > 0) {
      setTimeout(() => {
        if (regionOutlineEl) regionOutlineEl.classList.remove('visible');
      }, durationMs);
    }
  }

  // Keep overlay mounted inside fullscreen element when toggling fullscreen
  document.addEventListener('fullscreenchange', () => {
    if (shadowHost) {
      const mountTarget = document.fullscreenElement || document.documentElement;
      if (shadowHost.parentNode !== mountTarget) {
        mountTarget.appendChild(shadowHost);
      }
    }
  });

  // =========================================================
  // Background Messaging Helper
  // =========================================================
  function sendToBackground(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: 'Không có phản hồi từ background.' });
          }
        });
      } catch (err) {
        resolve({ ok: false, error: err.message || String(err) });
      }
    });
  }

  // =========================================================
  // Hide / Restore Original Site Subtitles (Softsub)
  // =========================================================
  function restoreHiddenSiteSubNodes() {
    for (const [node, prev] of hiddenSubNodes.entries()) {
      if (node && node.dataset) {
        delete node.dataset.aisubHidden;
        if (prev.opacity) {
          node.style.setProperty('opacity', prev.opacity, prev.priority);
        } else {
          node.style.removeProperty('opacity');
        }
      }
    }
    hiddenSubNodes.clear();
  }

  function setHiddenSiteSubNodes(nodes) {
    if (!settings.hideOriginalSiteSub) {
      restoreHiddenSiteSubNodes();
      return;
    }

    const nextSet = new Set(nodes);
    for (const [node, prev] of Array.from(hiddenSubNodes.entries())) {
      if (!nextSet.has(node) || !document.contains(node)) {
        if (node && node.dataset) {
          delete node.dataset.aisubHidden;
          if (prev.opacity) {
            node.style.setProperty('opacity', prev.opacity, prev.priority);
          } else {
            node.style.removeProperty('opacity');
          }
        }
        hiddenSubNodes.delete(node);
      }
    }

    for (const node of nodes) {
      if (!node || (shadowHost && shadowHost.contains(node))) continue;
      if (!hiddenSubNodes.has(node)) {
        hiddenSubNodes.set(node, {
          opacity: node.style.getPropertyValue('opacity'),
          priority: node.style.getPropertyPriority('opacity')
        });
      }
      node.dataset.aisubHidden = '1';
      node.style.setProperty('opacity', '0', 'important');
    }
  }

  // =========================================================
  // Resilient Element Selector Builder
  // =========================================================
  function buildElementSelector(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';
    if (el.id && !/^\d/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }

    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === Node.ELEMENT_NODE && cur !== document.body && depth < 3) {
      let part = cur.tagName.toLowerCase();
      if (cur.id && !/^\d/.test(cur.id)) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      const classes = Array.from(cur.classList || [])
        .filter((c) => c && !/^aisub/i.test(c) && c.length < 48)
        .slice(0, 2);
      if (classes.length > 0) {
        part += '.' + classes.map((c) => CSS.escape(c)).join('.');
      }
      parts.unshift(part);
      cur = cur.parentElement;
      depth++;
    }
    return parts.join(' > ');
  }

  // =========================================================
  // Softsub Detection (Auto Selectors + TextTrack + Picked Element)
  // =========================================================
  function isNodeReadable(node) {
    if (!node || (shadowHost && shadowHost.contains(node))) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (style.opacity === '0' && node.dataset?.aisubHidden !== '1') return false;
    return true;
  }

  function extractSoftSubtitleText() {
    if (settings.mode === 'pick_element') {
      const matchedNodes = [];
      if (pickedElement && document.contains(pickedElement)) {
        matchedNodes.push(pickedElement);
      } else if (pickedSelector) {
        const nodes = document.querySelectorAll(pickedSelector);
        for (const node of nodes) {
          if (isNodeReadable(node)) matchedNodes.push(node);
        }
      }
      if (matchedNodes.length > 0) {
        setHiddenSiteSubNodes(matchedNodes);
        const parts = matchedNodes
          .map((n) => (n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        return parts.join(' ').trim();
      }
      setHiddenSiteSubNodes([]);
      return '';
    }

    for (const selector of SITE_SUBTITLE_SELECTORS) {
      const nodes = document.querySelectorAll(selector);
      if (nodes.length > 0) {
        const readableNodes = [];
        const parts = [];
        for (const node of nodes) {
          if (!isNodeReadable(node)) continue;
          const txt = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt) {
            readableNodes.push(node);
            parts.push(txt);
          }
        }
        const combined = parts.join(' ').trim();
        if (combined) {
          setHiddenSiteSubNodes(readableNodes);
          return combined;
        }
      }
    }

    setHiddenSiteSubNodes([]);

    // Fallback: active HTML5 TextTrack cues
    const videos = document.querySelectorAll('video');
    for (const video of videos) {
      const tracks = video.textTracks;
      if (!tracks) continue;
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (track.mode === 'showing' && track.activeCues && track.activeCues.length > 0) {
          const texts = [];
          for (let j = 0; j < track.activeCues.length; j++) {
            const cue = track.activeCues[j];
            if (cue && cue.text) {
              texts.push(cue.text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
            }
          }
          const combined = texts.join(' ').trim();
          if (combined) return combined;
        }
      }
    }

    return '';
  }

  function hookVideoTextTracks() {
    const videos = document.querySelectorAll('video');
    for (const video of videos) {
      if (hookedVideos.has(video)) continue;
      hookedVideos.add(video);
      const tracks = video.textTracks;
      if (!tracks) continue;
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].addEventListener('cuechange', () => {
          if (tabEnabled && settings.mode === 'auto_soft') {
            scheduleSoftCheck();
          }
        });
      }
    }
  }

  function scheduleSoftCheck() {
    if (softDebounceTimer) clearTimeout(softDebounceTimer);
    softDebounceTimer = setTimeout(() => {
      processSoftSubtitle();
    }, 180);
  }

  async function processSoftSubtitle() {
    if (!tabEnabled) return;
    if (settings.mode !== 'auto_soft' && settings.mode !== 'pick_element') return;

    const text = extractSoftSubtitleText();
    if (!text) {
      if (lastSoftText && !emptyClearTimer) {
        emptyClearTimer = setTimeout(() => {
          emptyClearTimer = null;
          if (!tabEnabled) return;
          const stillEmpty = !extractSoftSubtitleText();
          if (stillEmpty && !hasActiveError) {
            lastSoftText = '';
            if (viEl) viEl.textContent = '';
            if (origEl) origEl.textContent = '';
            hideOverlayBox();
          }
        }, 700);
      }
      return;
    }

    if (emptyClearTimer) {
      clearTimeout(emptyClearTimer);
      emptyClearTimer = null;
    }

    if (text === lastSoftText) return;
    lastSoftText = text;

    const mySeq = ++translateSeq;
    showSubtitle(viEl?.textContent || '...', text, 'Đang dịch...');

    const res = await sendToBackground({ type: 'TRANSLATE_TEXT', text });
    if (mySeq !== translateSeq || !tabEnabled) return;

    if (res.ok && res.vi) {
      showSubtitle(res.vi, text, '');
    } else {
      showSubtitle(viEl?.textContent || '', text, res.error || 'Lỗi dịch phụ đề', true);
    }
  }

  function startSoftMode() {
    stopHardsubLoop();
    hookVideoTextTracks();
    ensureOverlay();

    const modeHint =
      settings.mode === 'pick_element'
        ? pickedElement || pickedSelector
          ? 'Đang theo dõi phần tử phụ đề đã chọn...'
          : 'Hãy bấm "Chọn chữ" để click vào dòng phụ đề trên video.'
        : 'Đang chờ phụ đề mềm (CC) trên video...';

    showSubtitle('', '', modeHint);

    if (softObserver) softObserver.disconnect();
    softObserver = new MutationObserver(() => {
      scheduleSoftCheck();
    });
    softObserver.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });

    if (softPollTimer) clearInterval(softPollTimer);
    softPollTimer = setInterval(() => {
      hookVideoTextTracks();
      processSoftSubtitle();
    }, 500);

    processSoftSubtitle();
  }

  function stopSoftMode() {
    if (softObserver) {
      softObserver.disconnect();
      softObserver = null;
    }
    if (softPollTimer) {
      clearInterval(softPollTimer);
      softPollTimer = null;
    }
    if (softDebounceTimer) {
      clearTimeout(softDebounceTimer);
      softDebounceTimer = null;
    }
    if (emptyClearTimer) {
      clearTimeout(emptyClearTimer);
      emptyClearTimer = null;
    }
    restoreHiddenSiteSubNodes();
    lastSoftText = '';
    hasActiveError = false;
  }

  // =========================================================
  // Interactive Element Picker (for Softsub on ANY site)
  // =========================================================
  function startElementPicker() {
    cancelActivePicker();
    const highlight = document.createElement('div');
    Object.assign(highlight.style, {
      position: 'fixed',
      pointerEvents: 'none',
      zIndex: '2147483646',
      border: '2px solid #38bdf8',
      background: 'rgba(56, 189, 248, 0.18)',
      borderRadius: '4px',
      transition: 'all 0.06s ease'
    });

    const banner = document.createElement('div');
    Object.assign(banner.style, {
      position: 'fixed',
      top: '14px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      background: '#0f172a',
      color: '#f8fafc',
      padding: '8px 16px',
      borderRadius: '999px',
      fontSize: '13px',
      fontFamily: 'system-ui, sans-serif',
      border: '1px solid rgba(56,189,248,0.6)',
      boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
      pointerEvents: 'none'
    });
    banner.textContent = 'Click vào dòng phụ đề đang hiện trên video (nhấn ESC để hủy)';

    const rootTarget = document.fullscreenElement || document.documentElement;
    rootTarget.appendChild(highlight);
    rootTarget.appendChild(banner);

    let hovered = null;

    const onMove = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || el === highlight || el === banner || (shadowHost && shadowHost.contains(el))) return;
      hovered = el;
      const r = el.getBoundingClientRect();
      highlight.style.left = `${r.left}px`;
      highlight.style.top = `${r.top}px`;
      highlight.style.width = `${r.width}px`;
      highlight.style.height = `${r.height}px`;
    };

    const onClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (hovered) {
        pickedElement = hovered;
        pickedSelector = buildElementSelector(hovered);
        settings.mode = 'pick_element';
        tabEnabled = true;
        chrome.storage.local.set({ mode: 'pick_element' });
        cleanup();
        lastSoftText = '';
        startSoftMode();
      } else {
        cleanup();
      }
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') cleanup();
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      highlight.remove();
      banner.remove();
      activePickerCleanup = null;
    };

    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    activePickerCleanup = cleanup;
  }

  // =========================================================
  // Video Geometry (object-fit aware) & Hardsub Region Picker
  // =========================================================
  function getRenderedVideoRect(video) {
    const vr = video.getBoundingClientRect();
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || !vr.width || !vr.height) {
      return { left: vr.left, top: vr.top, width: vr.width, height: vr.height };
    }

    const fit = window.getComputedStyle(video).objectFit || 'contain';
    let width = vr.width;
    let height = vr.height;

    if (fit === 'fill') {
      width = vr.width;
      height = vr.height;
    } else if (fit === 'cover') {
      const scale = Math.max(vr.width / vw, vr.height / vh);
      width = vw * scale;
      height = vh * scale;
    } else if (fit === 'none') {
      width = vw;
      height = vh;
    } else if (fit === 'scale-down') {
      const scale = Math.min(1, vr.width / vw, vr.height / vh);
      width = vw * scale;
      height = vh * scale;
    } else {
      // 'contain' (default for <video>)
      const scale = Math.min(vr.width / vw, vr.height / vh);
      width = vw * scale;
      height = vh * scale;
    }

    const left = vr.left + (vr.width - width) / 2;
    const top = vr.top + (vr.height - height) / 2;
    return { left, top, width, height };
  }

  function findOverlappingVideo(rect) {
    const videos = Array.from(document.querySelectorAll('video'));
    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) continue;
      const painted = getRenderedVideoRect(v);
      const right = painted.left + painted.width;
      const bottom = painted.top + painted.height;
      const ix = Math.max(0, Math.min(rect.x + rect.width, right) - Math.max(rect.x, painted.left));
      const iy = Math.max(0, Math.min(rect.y + rect.height, bottom) - Math.max(rect.y, painted.top));
      const area = ix * iy;
      if (area > bestArea) {
        bestArea = area;
        best = { video: v, painted };
      }
    }
    return bestArea > rect.width * rect.height * 0.4 ? best : null;
  }

  function getCurrentHardsubRect() {
    if (hardsubVideoBinding) {
      const { video, nx, ny, nw, nh } = hardsubVideoBinding;
      if (video && document.contains(video) && video.videoWidth > 0 && video.videoHeight > 0) {
        const painted = getRenderedVideoRect(video);
        if (painted.width > 0 && painted.height > 0) {
          return {
            x: painted.left + nx * painted.width,
            y: painted.top + ny * painted.height,
            width: Math.max(10, nw * painted.width),
            height: Math.max(10, nh * painted.height)
          };
        }
      }
    }
    return hardsubRect;
  }

  function startRegionPicker() {
    cancelActivePicker();
    const veil = document.createElement('div');
    Object.assign(veil.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483646',
      background: 'rgba(2, 6, 23, 0.35)',
      cursor: 'crosshair'
    });

    const box = document.createElement('div');
    Object.assign(box.style, {
      position: 'fixed',
      border: '2px solid #38bdf8',
      background: 'rgba(56, 189, 248, 0.16)',
      display: 'none',
      pointerEvents: 'none',
      zIndex: '2147483647'
    });

    const banner = document.createElement('div');
    Object.assign(banner.style, {
      position: 'fixed',
      top: '14px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      background: '#0f172a',
      color: '#f8fafc',
      padding: '8px 16px',
      borderRadius: '999px',
      fontSize: '13px',
      fontFamily: 'system-ui, sans-serif',
      border: '1px solid rgba(56,189,248,0.6)',
      boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
      pointerEvents: 'none'
    });
    banner.textContent = 'Kéo chuột khoanh vùng phụ đề cứng trên video (nhấn ESC để hủy)';

    const rootTarget = document.fullscreenElement || document.documentElement;
    rootTarget.appendChild(veil);
    rootTarget.appendChild(box);
    rootTarget.appendChild(banner);

    let startX = 0;
    let startY = 0;
    let drawing = false;
    let rect = null;

    const onDown = (e) => {
      if (e.button !== 0) return;
      drawing = true;
      startX = e.clientX;
      startY = e.clientY;
      box.style.display = 'block';
      box.style.left = `${startX}px`;
      box.style.top = `${startY}px`;
      box.style.width = '0px';
      box.style.height = '0px';
      e.preventDefault();
    };

    const onMove = (e) => {
      if (!drawing) return;
      const x = Math.min(startX, e.clientX);
      const y = Math.min(startY, e.clientY);
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);
      rect = { x, y, width: w, height: h };
      box.style.left = `${x}px`;
      box.style.top = `${y}px`;
      box.style.width = `${w}px`;
      box.style.height = `${h}px`;
    };

    const onUp = () => {
      if (!drawing) return;
      drawing = false;
      cleanup();
      if (rect && rect.width >= 30 && rect.height >= 16) {
        hardsubRect = rect;
        const match = findOverlappingVideo(rect);
        if (match && match.painted.width > 0 && match.painted.height > 0) {
          const { video, painted } = match;
          hardsubVideoBinding = {
            video,
            nx: (rect.x - painted.left) / painted.width,
            ny: (rect.y - painted.top) / painted.height,
            nw: rect.width / painted.width,
            nh: rect.height / painted.height
          };
        } else {
          hardsubVideoBinding = null;
        }
        prevGraySample = null;
        lastHardsubOrig = '';
        lastScannedVideoTime = null;
        hardsubBackoffUntil = 0;
        hardsubErrorCount = 0;
        settings.mode = 'hardsub_region';
        tabEnabled = true;
        chrome.storage.local.set({ mode: 'hardsub_region' });
        flashRegionOutline(rect, 1800);
        startHardsubLoop();
      }
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') cleanup();
    };

    const cleanup = () => {
      veil.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKeyDown, true);
      veil.remove();
      box.remove();
      banner.remove();
      activePickerCleanup = null;
    };

    veil.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKeyDown, true);
    activePickerCleanup = cleanup;
  }

  function cancelActivePicker() {
    if (activePickerCleanup) {
      activePickerCleanup();
      activePickerCleanup = null;
    }
  }

  function computeGraySample(canvas) {
    const sampleW = 96;
    const sampleH = 24;
    const tmp = document.createElement('canvas');
    tmp.width = sampleW;
    tmp.height = sampleH;
    const ctx = tmp.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, sampleW, sampleH);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    const gray = new Uint8Array(sampleW * sampleH);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    }
    return gray;
  }

  function frameDiffScore(a, b) {
    if (!a || !b || a.length !== b.length) return 255;
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      sum += Math.abs(a[i] - b[i]);
    }
    return sum / a.length;
  }

  function rectsOverlap(a, b) {
    return !(
      a.x + a.width < b.left ||
      a.x > b.right ||
      a.y + a.height < b.top ||
      a.y > b.bottom
    );
  }

  async function captureRegionCanvas(rect) {
    // 1. Try direct <video> frame capture (fastest, zero overlay flicker)
    const match = findOverlappingVideo(rect);
    if (match) {
      const { video, painted } = match;
      const scaleX = video.videoWidth / painted.width;
      const scaleY = video.videoHeight / painted.height;
      const rawSx = (rect.x - painted.left) * scaleX;
      const rawSy = (rect.y - painted.top) * scaleY;
      const sx = Math.max(0, rawSx);
      const sy = Math.max(0, rawSy);
      const sw = Math.min(video.videoWidth - sx, rect.width * scaleX - Math.max(0, -rawSx));
      const sh = Math.min(video.videoHeight - sy, rect.height * scaleY - Math.max(0, -rawSy));

      if (sw > 10 && sh > 10) {
        const maxW = 768;
        const ratio = sw > maxW ? maxW / sw : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(sw * ratio);
        canvas.height = Math.round(sh * ratio);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        try {
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          return { canvas, dataUrl };
        } catch {
          // Cross-origin video tainted canvas -> fall back to captureVisibleTab
        }
      }
    }

    // 2. Fallback: captureVisibleTab via background service worker
    let hidOverlay = false;
    if (overlayBox && !overlayBox.classList.contains('hidden')) {
      const obRect = overlayBox.getBoundingClientRect();
      if (rectsOverlap(rect, obRect)) {
        overlayBox.style.opacity = '0';
        hidOverlay = true;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
    }

    const cap = await sendToBackground({ type: 'CAPTURE_VISIBLE_TAB' });
    if (hidOverlay && overlayBox) {
      overlayBox.style.opacity = '';
    }

    if (cap.skipped) {
      return { skipped: true };
    }

    if (!cap.ok || !cap.dataUrl) {
      throw new Error(cap.error || 'Không thể chụp vùng màn hình.');
    }

    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = cap.dataUrl;
    });

    const dpr = window.devicePixelRatio || 1;
    const sx = Math.max(0, Math.round(rect.x * dpr));
    const sy = Math.max(0, Math.round(rect.y * dpr));
    const sw = Math.min(img.width - sx, Math.round(rect.width * dpr));
    const sh = Math.min(img.height - sy, Math.round(rect.height * dpr));

    if (sw <= 1 || sh <= 1) {
      return { skipped: true };
    }

    const maxW = 768;
    const ratio = sw > maxW ? maxW / sw : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw * ratio));
    canvas.height = Math.max(1, Math.round(sh * ratio));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    return { canvas, dataUrl };
  }

  async function runHardsubTick() {
    if (!tabEnabled || settings.mode !== 'hardsub_region') return;
    if (document.hidden || Date.now() < hardsubBackoffUntil) return;
    const rect = getCurrentHardsubRect();
    if (!rect || hardsubBusy) return;

    const match = findOverlappingVideo(rect);
    if (match?.video) {
      const v = match.video;
      if (v.paused || v.ended) {
        if (lastScannedVideoTime === v.currentTime) return;
      }
      lastScannedVideoTime = v.currentTime;
    }

    hardsubBusy = true;
    try {
      const captured = await captureRegionCanvas(rect);
      if (captured.skipped || !captured.canvas || !captured.dataUrl) return;

      const sample = computeGraySample(captured.canvas);
      const diff = frameDiffScore(sample, prevGraySample);

      // Skip AI call if the subtitle region has barely changed
      if (prevGraySample && diff < 7.5) {
        return;
      }
      prevGraySample = sample;

      if (!viEl?.textContent) {
        showSubtitle('', '', 'AI đang đọc & dịch vùng phụ đề...');
      }

      const res = await sendToBackground({ type: 'TRANSLATE_IMAGE', imageDataUrl: captured.dataUrl });
      if (!tabEnabled || settings.mode !== 'hardsub_region') return;

      if (res.ok) {
        hardsubErrorCount = 0;
        hardsubBackoffUntil = 0;

        if (res.vi) {
          if (res.orig && res.orig === lastHardsubOrig && viEl?.textContent) {
            showSubtitle(viEl.textContent, origEl?.textContent || res.orig, '');
          } else {
            lastHardsubOrig = res.orig || '';
            showSubtitle(res.vi, res.orig || '', '');
          }
        } else {
          lastHardsubOrig = '';
          showSubtitle('', '', 'Đang theo dõi vùng phụ đề...');
        }
      } else {
        hardsubErrorCount++;
        hardsubBackoffUntil = Date.now() + Math.min(20000, 4000 * hardsubErrorCount);
        showSubtitle(viEl?.textContent || '', origEl?.textContent || '', res.error || 'Lỗi AI Vision', true);
      }
    } catch (err) {
      hardsubErrorCount++;
      hardsubBackoffUntil = Date.now() + Math.min(20000, 4000 * hardsubErrorCount);
      showSubtitle(viEl?.textContent || '', origEl?.textContent || '', err.message || 'Lỗi chụp vùng phụ đề', true);
    } finally {
      hardsubBusy = false;
    }
  }

  function startHardsubLoop() {
    stopSoftMode();
    stopHardsubLoop();
    ensureOverlay();

    const rect = getCurrentHardsubRect();
    if (!rect) {
      showSubtitle('', '', 'Hãy bấm "Khoanh vùng" để chọn khu vực phụ đề cứng trên video.');
      return;
    }

    showSubtitle('', '', 'Đang quét vùng phụ đề cứng bằng AI Vision...');
    const interval = Math.max(600, Number(settings.scanIntervalMs) || 1200);
    runHardsubTick();
    hardsubTimer = setInterval(runHardsubTick, interval);
  }

  function stopHardsubLoop() {
    if (hardsubTimer) {
      clearInterval(hardsubTimer);
      hardsubTimer = null;
    }
    hardsubBusy = false;
    prevGraySample = null;
    lastScannedVideoTime = null;
    hardsubBackoffUntil = 0;
    hardsubErrorCount = 0;
  }

  // =========================================================
  // Lifecycle & Settings Sync
  // =========================================================
  function stopAllModes() {
    cancelActivePicker();
    stopSoftMode();
    stopHardsubLoop();
    hideOverlay();
    sendToBackground({ type: 'CLEAR_CONTEXT' });
  }

  function startActiveMode() {
    if (settings.mode === 'hardsub_region') {
      startHardsubLoop();
    } else {
      startSoftMode();
    }
  }

  function setTabEnabled(nextEnabled) {
    const enabled = Boolean(nextEnabled);
    if (enabled === tabEnabled) return;
    tabEnabled = enabled;
    if (tabEnabled) {
      startActiveMode();
    } else {
      stopAllModes();
    }
  }

  function getTabStatusPayload() {
    return {
      ok: true,
      enabled: tabEnabled,
      mode: settings.mode,
      hostname: location.hostname,
      hasPickedElement: Boolean((pickedElement && document.contains(pickedElement)) || pickedSelector),
      hasHardsubRegion: Boolean(getCurrentHardsubRect())
    };
  }

  function applySettings(newSettings) {
    const prevMode = settings.mode;
    const prevInterval = settings.scanIntervalMs;
    settings = { ...DEFAULT_SETTINGS, ...newSettings };

    if (!initialAutoCheckDone) {
      initialAutoCheckDone = true;
      if (
        Array.isArray(settings.autoEnableHosts) &&
        settings.autoEnableHosts.includes(location.hostname)
      ) {
        tabEnabled = true;
      }
    }

    applyOverlayStyle();

    if (!tabEnabled) {
      return;
    }

    if (prevMode !== settings.mode || prevInterval !== settings.scanIntervalMs) {
      startActiveMode();
    }
  }

  chrome.storage.local.get(DEFAULT_SETTINGS, (stored) => {
    applySettings(stored);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const updated = { ...settings };
    for (const [k, v] of Object.entries(changes)) {
      updated[k] = v.newValue;
    }
    applySettings(updated);
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'START_ELEMENT_PICKER') {
      startElementPicker();
      sendResponse({ ok: true });
      return false;
    }
    if (message?.type === 'START_REGION_PICKER') {
      startRegionPicker();
      sendResponse({ ok: true });
      return false;
    }
    if (message?.type === 'SET_TAB_ENABLED') {
      setTabEnabled(message.enabled);
      sendResponse(getTabStatusPayload());
      return false;
    }
    if (message?.type === 'TOGGLE_TAB_ENABLED') {
      setTabEnabled(!tabEnabled);
      sendResponse(getTabStatusPayload());
      return false;
    }
    if (message?.type === 'GET_TAB_STATUS') {
      sendResponse(getTabStatusPayload());
      return false;
    }
    return false;
  });
})();
