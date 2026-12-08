import { DEFAULT_SETTINGS } from '../shared/constants.js';

const $ = (id) => document.getElementById(id);

const els = {
  enabled: $('enabled'),
  mode: $('mode'),
  sourceLang: $('sourceLang'),
  style: $('style'),
  provider: $('provider'),
  geminiFields: $('geminiFields'),
  openaiFields: $('openaiFields'),
  geminiApiKey: $('geminiApiKey'),
  geminiModel: $('geminiModel'),
  openaiApiKey: $('openaiApiKey'),
  openaiBaseUrl: $('openaiBaseUrl'),
  openaiModel: $('openaiModel'),
  showOriginal: $('showOriginal'),
  hideOriginalSiteSub: $('hideOriginalSiteSub'),
  autoEnableHost: $('autoEnableHost'),
  autoEnableHostLabel: $('autoEnableHostLabel'),
  fontSize: $('fontSize'),
  fontSizeVal: $('fontSizeVal'),
  bgOpacity: $('bgOpacity'),
  bgOpacityVal: $('bgOpacityVal'),
  scanIntervalMs: $('scanIntervalMs'),
  scanIntervalVal: $('scanIntervalVal'),
  btnPickElement: $('btnPickElement'),
  btnPickRegion: $('btnPickRegion'),
  btnTestApi: $('btnTestApi'),
  testStatus: $('testStatus')
};

let activeHostname = '';
let currentAutoHosts = [];
let saveDebounceTimer = null;

function toggleProviderFields(provider) {
  const isGemini = provider === 'gemini';
  els.geminiFields.classList.toggle('hidden', !isGemini);
  els.openaiFields.classList.toggle('hidden', isGemini);
}

function collectSettings() {
  return {
    mode: els.mode.value,
    sourceLang: els.sourceLang.value,
    style: els.style.value,
    provider: els.provider.value,
    geminiApiKey: els.geminiApiKey.value.trim(),
    geminiModel: els.geminiModel.value.trim() || DEFAULT_SETTINGS.geminiModel,
    openaiApiKey: els.openaiApiKey.value.trim(),
    openaiBaseUrl: els.openaiBaseUrl.value.trim() || DEFAULT_SETTINGS.openaiBaseUrl,
    openaiModel: els.openaiModel.value.trim() || DEFAULT_SETTINGS.openaiModel,
    showOriginal: els.showOriginal.checked,
    hideOriginalSiteSub: els.hideOriginalSiteSub.checked,
    autoEnableHosts: currentAutoHosts,
    fontSize: Number(els.fontSize.value),
    bgOpacity: Number(els.bgOpacity.value),
    scanIntervalMs: Number(els.scanIntervalMs.value)
  };
}

function saveSettingsNow() {
  if (saveDebounceTimer) {
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = null;
  }
  const data = collectSettings();
  return chrome.storage.local.set(data);
}

function saveSettingsDebounced(delayMs = 150) {
  if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
  saveDebounceTimer = setTimeout(() => {
    saveDebounceTimer = null;
    chrome.storage.local.set(collectSettings());
  }, delayMs);
}

function updateRangeLabels() {
  els.fontSizeVal.textContent = `${els.fontSize.value}px`;
  els.bgOpacityVal.textContent = `${Math.round(Number(els.bgOpacity.value) * 100)}%`;
  els.scanIntervalVal.textContent = `${(Number(els.scanIntervalMs.value) / 1000).toFixed(1)}s`;
}

function sendTabMessagePromise(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(res);
      }
    });
  });
}

async function ensureContentScript(tab, message) {
  if (!tab?.id) {
    throw new Error('Không tìm thấy tab đang mở.');
  }
  if (!tab.url || !/^https?:\/\//i.test(tab.url)) {
    throw new Error('Chỉ hỗ trợ trên trang web http/https.');
  }

  try {
    return await sendTabMessagePromise(tab.id, message);
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['src/content/content.js']
    });
    return await sendTabMessagePromise(tab.id, message);
  }
}

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return ensureContentScript(tab, message);
}

async function loadSettingsWithMigration() {
  let localData = await chrome.storage.local.get(null);
  if (!localData.geminiApiKey && !localData.openaiApiKey) {
    try {
      const syncData = await chrome.storage.sync.get(null);
      if (syncData && Object.keys(syncData).length > 0) {
        const merged = { ...syncData, ...localData };
        delete merged.enabled;
        await chrome.storage.local.set(merged);
        localData = merged;
      }
    } catch {
      // Ignore sync fallback error
    }
  }
  const merged = { ...DEFAULT_SETTINGS, ...localData };
  if (/^gemini-2\.5/i.test(merged.geminiModel || '')) {
    merged.geminiModel = DEFAULT_SETTINGS.geminiModel;
    await chrome.storage.local.set({ geminiModel: merged.geminiModel });
  }
  return merged;
}

async function init() {
  const s = await loadSettingsWithMigration();

  els.mode.value = s.mode;
  els.sourceLang.value = s.sourceLang;
  els.style.value = s.style;
  els.provider.value = s.provider;
  els.geminiApiKey.value = s.geminiApiKey;
  els.geminiModel.value = s.geminiModel;
  els.openaiApiKey.value = s.openaiApiKey;
  els.openaiBaseUrl.value = s.openaiBaseUrl;
  els.openaiModel.value = s.openaiModel;
  els.showOriginal.checked = Boolean(s.showOriginal);
  els.hideOriginalSiteSub.checked = Boolean(s.hideOriginalSiteSub);
  els.fontSize.value = String(s.fontSize);
  els.bgOpacity.value = String(s.bgOpacity);
  els.scanIntervalMs.value = String(s.scanIntervalMs);
  currentAutoHosts = Array.isArray(s.autoEnableHosts) ? [...s.autoEnableHosts] : [];

  toggleProviderFields(s.provider);
  updateRangeLabels();

  // Query active tab status and hostname
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url && /^https?:\/\//i.test(tab.url)) {
      activeHostname = new URL(tab.url).hostname;
      els.autoEnableHostLabel.textContent = `Tự động bật trên trang này (${activeHostname})`;
      els.autoEnableHost.checked = currentAutoHosts.includes(activeHostname);
      const status = await ensureContentScript(tab, { type: 'GET_TAB_STATUS' });
      els.enabled.checked = Boolean(status?.enabled);
    } else {
      els.enabled.checked = false;
      els.enabled.disabled = true;
      els.autoEnableHost.disabled = true;
      els.autoEnableHostLabel.textContent = 'Không khả dụng trên trang hệ thống';
    }
  } catch {
    els.enabled.checked = false;
  }

  // Per-tab toggle switch
  els.enabled.addEventListener('change', async () => {
    await saveSettingsNow();
    try {
      const res = await sendToActiveTab({
        type: 'SET_TAB_ENABLED',
        enabled: els.enabled.checked
      });
      els.enabled.checked = Boolean(res?.enabled);
    } catch (err) {
      els.enabled.checked = !els.enabled.checked;
      els.testStatus.textContent = err.message;
      els.testStatus.className = 'status-text err';
    }
  });

  // Auto-enable host checkbox
  els.autoEnableHost.addEventListener('change', () => {
    if (!activeHostname) return;
    if (els.autoEnableHost.checked) {
      if (!currentAutoHosts.includes(activeHostname)) {
        currentAutoHosts.push(activeHostname);
      }
    } else {
      currentAutoHosts = currentAutoHosts.filter((h) => h !== activeHostname);
    }
    saveSettingsNow();
  });

  // Auto-save on change for selects & checkboxes
  for (const input of [els.mode, els.sourceLang, els.style, els.provider, els.showOriginal, els.hideOriginalSiteSub]) {
    input.addEventListener('change', () => {
      if (input === els.provider) toggleProviderFields(els.provider.value);
      saveSettingsNow();
    });
  }

  // Debounced save on input for sliders and text/API fields
  for (const slider of [els.fontSize, els.bgOpacity, els.scanIntervalMs]) {
    slider.addEventListener('input', () => {
      updateRangeLabels();
      saveSettingsDebounced(150);
    });
  }

  for (const txt of [els.geminiApiKey, els.geminiModel, els.openaiApiKey, els.openaiBaseUrl, els.openaiModel]) {
    txt.addEventListener('input', () => saveSettingsDebounced(150));
    txt.addEventListener('blur', saveSettingsNow);
  }

  // Eye toggles for password fields
  document.querySelectorAll('.eye-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = $(btn.dataset.target);
      if (!target) return;
      target.type = target.type === 'password' ? 'text' : 'password';
    });
  });

  // Quick actions
  els.btnPickElement.addEventListener('click', async () => {
    await saveSettingsNow();
    try {
      await sendToActiveTab({ type: 'START_ELEMENT_PICKER' });
      window.close();
    } catch (err) {
      els.testStatus.textContent = err.message;
      els.testStatus.className = 'status-text err';
    }
  });

  els.btnPickRegion.addEventListener('click', async () => {
    await saveSettingsNow();
    try {
      await sendToActiveTab({ type: 'START_REGION_PICKER' });
      window.close();
    } catch (err) {
      els.testStatus.textContent = err.message;
      els.testStatus.className = 'status-text err';
    }
  });

  // Save & Test API Key
  els.btnTestApi.addEventListener('click', async () => {
    await saveSettingsNow();
    const current = collectSettings();
    els.btnTestApi.disabled = true;
    els.testStatus.textContent = 'Đang kiểm tra kết nối AI...';
    els.testStatus.className = 'status-text';

    chrome.runtime.sendMessage({ type: 'TEST_API', settings: current }, (res) => {
      els.btnTestApi.disabled = false;
      if (chrome.runtime.lastError) {
        els.testStatus.textContent = chrome.runtime.lastError.message;
        els.testStatus.className = 'status-text err';
        return;
      }
      if (res?.ok && res.vi) {
        els.testStatus.textContent = `✓ Kết nối OK! Bản dịch thử: "${res.vi}"`;
        els.testStatus.className = 'status-text ok';
      } else {
        els.testStatus.textContent = `✕ ${res?.error || 'Không thể kết nối AI.'}`;
        els.testStatus.className = 'status-text err';
      }
    });
  });
}

init();
