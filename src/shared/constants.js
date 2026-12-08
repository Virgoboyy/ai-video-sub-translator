export const DEFAULT_SETTINGS = {
  // 'auto_soft' | 'pick_element' | 'hardsub_region'
  mode: 'auto_soft',
  // 'auto' | 'en' | 'zh'
  sourceLang: 'auto',
  // 'gemini' | 'openai'
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini',
  // Display preferences
  showOriginal: true,
  hideOriginalSiteSub: false,
  autoEnableHosts: [],
  fontSize: 20,
  bgOpacity: 0.78,
  viColor: '#ffffff',
  origColor: '#cbd5e1',
  // Hardsub scan interval in ms
  scanIntervalMs: 1200,
  // Translation style: 'natural' | 'literal' | 'anime_drama'
  style: 'natural'
};

export const STYLE_INSTRUCTIONS = {
  natural:
    'Dịch tự nhiên, trôi chảy như người Việt nói chuyện đời thường. Giữ đúng ngữ khí, thuật ngữ và xưng hô nhất quán theo ngữ cảnh.',
  literal:
    'Dịch sát nghĩa, rõ ràng, chính xác từng ý, phù hợp cho video học tập, bài giảng, kỹ thuật.',
  anime_drama:
    'Dịch theo phong cách phụ đề phim/drama/anime: ngắn gọn, giàu cảm xúc, xưng hô (anh/em, ta/ngươi, tôi/cậu...) tự nhiên theo ngữ cảnh phim.'
};

export const SITE_SUBTITLE_SELECTORS = [
  // YouTube
  '.ytp-caption-window-container .captions-text',
  '.caption-window .captions-text',
  // Bilibili
  '.bpx-player-subtitle-panel-text',
  '.bilibili-player-video-subtitle',
  // Netflix
  '.player-timedtext-text-container',
  // Udemy
  '[data-purpose="captions-cue-text"]',
  // Coursera
  '.rc-CaptionsTrack',
  // Vimeo
  '.vp-captions > span',
  // Twitch / generic video.js / Plyr / JWPlayer / DPlayer / Artplayer
  '.vjs-text-track-display',
  '.plyr__captions',
  '.jw-captions',
  '.dplayer-subtitle',
  '.art-subtitle'
];
