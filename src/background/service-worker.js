import { DEFAULT_SETTINGS, STYLE_INSTRUCTIONS } from '../shared/constants.js';

const MAX_CACHE_SIZE = 500;
const MAX_CONTEXT_LINES = 4;
const API_TIMEOUT_MS = 15000;

// LRU translation cache: key -> translated string
const translationCache = new Map();
// In-flight deduplication: key -> Promise<string>
const inFlightRequests = new Map();
// Per-tab context history: tabId -> Array<{ orig: string, vi: string }>
const tabContexts = new Map();

let migrationDone = false;

function getCached(key) {
  if (!translationCache.has(key)) return null;
  const val = translationCache.get(key);
  translationCache.delete(key);
  translationCache.set(key, val);
  return val;
}

function setCached(key, val) {
  if (translationCache.has(key)) {
    translationCache.delete(key);
  } else if (translationCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = translationCache.keys().next().value;
    translationCache.delete(oldestKey);
  }
  translationCache.set(key, val);
}

function pushContext(tabId, orig, vi) {
  if (!tabId || !orig || !vi) return;
  const list = tabContexts.get(tabId) || [];
  if (list.length > 0 && list[list.length - 1].orig === orig) return;
  list.push({ orig, vi });
  if (list.length > MAX_CONTEXT_LINES) list.shift();
  tabContexts.set(tabId, list);
}

function formatContextBlock(tabId) {
  const list = tabContexts.get(tabId);
  if (!list || list.length === 0) return '';
  const lines = list.map((item, idx) => `${idx + 1}. "${item.orig}" => "${item.vi}"`).join('\n');
  return `\nNgữ cảnh các câu phụ đề liền trước (để dịch nhất quán xưng hô và nội dung):\n${lines}\n`;
}

function getLangLabel(sourceLang) {
  if (sourceLang === 'en') return 'Tiếng Anh';
  if (sourceLang === 'zh') return 'Tiếng Trung (Giản thể / Phồn thể)';
  return 'Tiếng Anh hoặc Tiếng Trung';
}

async function migrateSyncToLocalIfNeeded() {
  if (migrationDone) return;
  migrationDone = true;
  try {
    const localData = await chrome.storage.local.get(null);
    if (!localData.geminiApiKey && !localData.openaiApiKey) {
      const syncData = await chrome.storage.sync.get(null);
      if (syncData && Object.keys(syncData).length > 0) {
        const merged = { ...syncData, ...localData };
        delete merged.enabled;
        await chrome.storage.local.set(merged);
      }
    }
  } catch {
    // Ignore storage migration errors
  }
}

async function getSettings() {
  await migrateSyncToLocalIfNeeded();
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  if (/^gemini-2\.5/i.test(merged.geminiModel || '')) {
    merged.geminiModel = DEFAULT_SETTINGS.geminiModel;
    chrome.storage.local.set({ geminiModel: merged.geminiModel });
  }
  return merged;
}

async function fetchWithTimeout(url, options, timeoutMs = API_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`Yêu cầu AI quá thời gian (${Math.round(timeoutMs / 1000)}s). Hãy kiểm tra mạng hoặc thử lại.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function buildTextSystemPrompt(settings, tabId) {
  const langLabel = getLangLabel(settings.sourceLang);
  const styleRule = STYLE_INSTRUCTIONS[settings.style] || STYLE_INSTRUCTIONS.natural;
  const contextBlock = formatContextBlock(tabId);
  return (
    `Bạn là chuyên gia dịch phụ đề video từ ${langLabel} sang Tiếng Việt.\n` +
    `Quy tắc:\n` +
    `- ${styleRule}\n` +
    `- Chỉ trả về DUY NHẤT câu dịch Tiếng Việt, KHÔNG giải thích, KHÔNG thêm ngoặc kép, KHÔNG thêm tiền tố.\n` +
    `- Nếu phụ đề gốc đã là Tiếng Việt hoặc chỉ là ký hiệu/số, giữ nguyên.\n` +
    contextBlock
  );
}

function buildVisionPrompt(settings, tabId) {
  const langLabel = getLangLabel(settings.sourceLang);
  const styleRule = STYLE_INSTRUCTIONS[settings.style] || STYLE_INSTRUCTIONS.natural;
  const contextBlock = formatContextBlock(tabId);
  return (
    `Đây là ảnh cắt từ vùng hiển thị phụ đề trên một video.\n` +
    `Nhiệm vụ:\n` +
    `1. Đọc chính xác dòng phụ đề gốc (${langLabel}) xuất hiện trong ảnh. Bỏ qua logo/watermark mờ nếu không phải phụ đề.\n` +
    `2. Dịch dòng phụ đề đó sang Tiếng Việt. ${styleRule}\n` +
    `3. Trả về DUY NHẤT một JSON hợp lệ theo đúng mẫu sau (không bọc markdown):\n` +
    `{"orig": "phụ đề gốc đọc được", "vi": "bản dịch tiếng Việt"}\n` +
    `Nếu trong ảnh KHÔNG có phụ đề chữ nào, trả về: {"orig": "", "vi": ""}\n` +
    contextBlock
  );
}

function parseJsonLoose(rawText) {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        // fall through
      }
    }
    return { orig: '', vi: cleaned };
  }
}

async function callGeminiText(settings, systemPrompt, userText) {
  const apiKey = settings.geminiApiKey?.trim();
  if (!apiKey) {
    throw new Error('Chưa nhập Gemini API Key. Hãy mở Popup để cấu hình.');
  }
  const model = settings.geminiModel || 'gemini-3.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1024
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(formatHttpError('Gemini', res.status, errText));
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return text.trim();
}

async function callGeminiVision(settings, prompt, imageDataUrl) {
  const apiKey = settings.geminiApiKey?.trim();
  if (!apiKey) {
    throw new Error('Chưa nhập Gemini API Key. Hãy mở Popup để cấu hình.');
  }
  const model = settings.geminiModel || 'gemini-3.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const base64Data = imageDataUrl.replace(/^data:image\/\w+;base64,/, '');
  const mimeMatch = imageDataUrl.match(/^data:(image\/\w+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: base64Data } }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 1024,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(formatHttpError('Gemini Vision', res.status, errText));
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return parseJsonLoose(text);
}

async function callOpenAIText(settings, systemPrompt, userText) {
  const apiKey = settings.openaiApiKey?.trim();
  if (!apiKey) {
    throw new Error('Chưa nhập OpenAI / Compatible API Key. Hãy mở Popup để cấu hình.');
  }
  const baseUrl = (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = settings.openaiModel || 'gpt-4o-mini';

  const res = await fetchWithTimeout(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 512,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userText }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(formatHttpError('OpenAI API', res.status, errText));
  }

  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim();
}

async function callOpenAIVision(settings, prompt, imageDataUrl) {
  const apiKey = settings.openaiApiKey?.trim();
  if (!apiKey) {
    throw new Error('Chưa nhập OpenAI / Compatible API Key. Hãy mở Popup để cấu hình.');
  }
  const baseUrl = (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = settings.openaiModel || 'gpt-4o-mini';

  const res = await fetchWithTimeout(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      max_tokens: 600,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: imageDataUrl, detail: 'low' } }
          ]
        }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(formatHttpError('OpenAI Vision', res.status, errText));
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || '';
  return parseJsonLoose(text);
}

function formatHttpError(providerName, status, body) {
  if (status === 401 || status === 403) {
    return `${providerName}: API Key không hợp lệ hoặc hết quyền (${status}).`;
  }
  if (status === 429) {
    return `${providerName}: Vượt giới hạn tần suất (429). Hãy chờ vài giây hoặc tăng khoảng quét.`;
  }
  if (status === 404) {
    return `${providerName}: Không tìm thấy model (404). Kiểm tra lại tên model.`;
  }
  const snippet = body ? body.slice(0, 140) : '';
  return `${providerName} lỗi ${status}${snippet ? ': ' + snippet : ''}`;
}

function buildTextCacheKey(settings, cleanText) {
  const model = settings.provider === 'gemini' ? settings.geminiModel : settings.openaiModel;
  return `${settings.provider}|${model}|${settings.sourceLang}|${settings.style}|${cleanText}`;
}

async function handleTranslateText(text, tabId) {
  const cleanText = (text || '').replace(/\s+/g, ' ').trim();
  if (!cleanText) return { vi: '' };

  const settings = await getSettings();
  const cacheKey = buildTextCacheKey(settings, cleanText);

  const cached = getCached(cacheKey);
  if (cached !== null) {
    pushContext(tabId, cleanText, cached);
    return { vi: cached, cached: true };
  }

  if (inFlightRequests.has(cacheKey)) {
    const vi = await inFlightRequests.get(cacheKey);
    return { vi };
  }

  const systemPrompt = buildTextSystemPrompt(settings, tabId);
  const promise = (async () => {
    const vi =
      settings.provider === 'gemini'
        ? await callGeminiText(settings, systemPrompt, cleanText)
        : await callOpenAIText(settings, systemPrompt, cleanText);
    if (vi) {
      setCached(cacheKey, vi);
      pushContext(tabId, cleanText, vi);
    }
    return vi;
  })();

  inFlightRequests.set(cacheKey, promise);
  try {
    const vi = await promise;
    return { vi };
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

async function handleTranslateImage(imageDataUrl, tabId) {
  if (!imageDataUrl) return { orig: '', vi: '' };
  const settings = await getSettings();
  const prompt = buildVisionPrompt(settings, tabId);

  const result =
    settings.provider === 'gemini'
      ? await callGeminiVision(settings, prompt, imageDataUrl)
      : await callOpenAIVision(settings, prompt, imageDataUrl);

  const orig = (result?.orig || '').replace(/\s+/g, ' ').trim();
  const vi = (result?.vi || '').trim();

  if (orig && vi) {
    const cacheKey = buildTextCacheKey(settings, orig);
    setCached(cacheKey, vi);
    pushContext(tabId, orig, vi);
  }
  return { orig, vi };
}

chrome.runtime.onInstalled.addListener(() => {
  migrateSyncToLocalIfNeeded();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabContexts.delete(tabId);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-translate') return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) return;

    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_TAB_ENABLED' });
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['src/content/content.js']
      });
      await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_TAB_ENABLED' });
    }
  } catch {
    // Ignore tabs where scripting cannot run
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender?.tab?.id;

  if (message?.type === 'TRANSLATE_TEXT') {
    handleTranslateText(message.text, tabId)
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'TRANSLATE_IMAGE') {
    handleTranslateImage(message.imageDataUrl, tabId)
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'CAPTURE_VISIBLE_TAB') {
    if (!sender?.tab?.active) {
      sendResponse({ ok: false, skipped: true });
      return false;
    }
    const windowId = sender.tab.windowId;
    chrome.tabs
      .captureVisibleTab(windowId, { format: 'jpeg', quality: 82 })
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'CLEAR_CONTEXT') {
    if (tabId) tabContexts.delete(tabId);
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === 'TEST_API') {
    (async () => {
      const settings = message.settings ? { ...DEFAULT_SETTINGS, ...message.settings } : await getSettings();
      const testSystem = 'Dịch sang Tiếng Việt, chỉ trả về bản dịch.';
      const vi =
        settings.provider === 'gemini'
          ? await callGeminiText(settings, testSystem, 'Hello, subtitles are working!')
          : await callOpenAIText(settings, testSystem, 'Hello, subtitles are working!');
      return { vi };
    })()
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  return false;
});
