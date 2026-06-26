// service-worker.js — Word Bingo game controller
// Manages game state, Groq Whisper API calls, word matching, and win detection

// ── Game State ───────────────────────────────────────────────────────────────

let gameState = {
  status: 'idle',   // idle | playing | won
  words: [],        // 9 target words (lowercase)
  originalWords: [],// 9 target words (original case)
  matched: new Array(9).fill(false),
  winningLine: null,
  groqKey: '',
};

let activeTabId = null;
let isCapturing  = false;
let keepAliveInterval = null;
let processingChunk   = false;

// Win lines: all 8 possible 3-in-a-row combinations
const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], // rows
  [0, 3, 6], [1, 4, 7], [2, 5, 8], // columns
  [0, 4, 8], [2, 4, 6],             // diagonals
];

// ── Keep-alive ───────────────────────────────────────────────────────────────

function startKeepAlive() {
  keepAliveInterval = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
}

function stopKeepAlive() {
  clearInterval(keepAliveInterval);
  keepAliveInterval = null;
}

// ── Load API key ─────────────────────────────────────────────────────────────

async function loadKey() {
  return new Promise(resolve => {
    chrome.storage.local.get(['groqKey'], (data) => {
      gameState.groqKey = data.groqKey || '';
      resolve();
    });
  });
}

// ── Groq Whisper API ─────────────────────────────────────────────────────────

async function transcribeAudio(audioBase64) {
  if (!gameState.groqKey) return '';

  try {
    // Convert base64 to Uint8Array
    const binaryStr = atob(audioBase64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    const audioBlob = new Blob([bytes], { type: 'audio/webm' });

    // Build FormData
    const formData = new FormData();
    formData.append('file', audioBlob, 'audio.webm');
    formData.append('model', 'whisper-large-v3');
    formData.append('language', 'id');
    formData.append('response_format', 'text');

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + gameState.groqKey },
      body: formData,
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error('[service-worker] Groq API error:', res.status, errText);

      // Notify overlay of error
      if (activeTabId) {
        let msg = 'Groq API error: ' + res.status;
        if (res.status === 429) msg = 'Rate limit — terlalu banyak request. Tunggu sebentar...';
        if (res.status === 401) msg = 'API key tidak valid. Periksa kembali key Anda.';
        chrome.tabs.sendMessage(activeTabId, { type: 'GAME_ERROR', message: msg }).catch(() => {});
      }
      return '';
    }

    const text = await res.text();
    return text.trim();
  } catch (err) {
    console.error('[service-worker] transcription error:', err);
    return '';
  }
}

// ── Word Matching ────────────────────────────────────────────────────────────

function matchWords(transcript) {
  if (!transcript || gameState.status !== 'playing') return;

  // Normalize transcript: lowercase, strip punctuation
  const cleanTranscript = transcript.toLowerCase().replace(/[.,!?;:'"()\-–—]/g, ' ');
  const transcriptWords = cleanTranscript.split(/\s+/).filter(w => w.length > 0);

  let newMatches = [];

  for (let i = 0; i < gameState.words.length; i++) {
    if (gameState.matched[i]) continue; // already matched

    const target = gameState.words[i]; // already lowercase

    if (target.includes(' ')) {
      // Multi-word target: check if phrase exists in cleaned transcript
      if (cleanTranscript.includes(target)) {
        gameState.matched[i] = true;
        newMatches.push(i);
        console.log('[service-worker] MATCH (phrase):', gameState.originalWords[i]);
      }
    } else {
      // Single word: check if any transcript word matches exactly
      if (transcriptWords.includes(target)) {
        gameState.matched[i] = true;
        newMatches.push(i);
        console.log('[service-worker] MATCH:', gameState.originalWords[i]);
      }
    }
  }

  // Send transcript to overlay for display
  if (activeTabId) {
    chrome.tabs.sendMessage(activeTabId, {
      type: 'TRANSCRIPT_UPDATE',
      text: transcript,
      matchedWords: gameState.originalWords.filter((_, i) => gameState.matched[i]),
    }).catch(() => {});
  }

  // Notify overlay of new matches
  if (newMatches.length > 0 && activeTabId) {
    chrome.tabs.sendMessage(activeTabId, {
      type: 'WORD_MATCHED',
      matched: [...gameState.matched],
      newMatches: newMatches,
    }).catch(() => {});

    console.log('[service-worker] matches:', newMatches.length, '| total:', gameState.matched.filter(Boolean).length + '/9');

    // Check for win
    checkWin();
  }
}

// ── Win Detection ────────────────────────────────────────────────────────────

function checkWin() {
  for (const line of WIN_LINES) {
    if (line.every(i => gameState.matched[i])) {
      gameState.status = 'won';
      gameState.winningLine = line;

      console.log('[service-worker] BINGO! Winning line:', line);

      if (activeTabId) {
        chrome.tabs.sendMessage(activeTabId, {
          type: 'BINGO_WIN',
          winningLine: line,
          matched: [...gameState.matched],
        }).catch(() => {});
      }
      return;
    }
  }
}

// ── Start / Stop Game ────────────────────────────────────────────────────────

async function startGame(words) {
  if (isCapturing) return;

  await loadKey();
  if (!gameState.groqKey) {
    throw new Error('Groq API key belum diisi. Masukkan di popup extension.');
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('Tidak ada tab aktif.');
  activeTabId = tab.id;

  // Initialize game state
  gameState.originalWords = [...words];
  gameState.words   = words.map(w => w.toLowerCase().trim());
  gameState.matched = new Array(9).fill(false);
  gameState.status  = 'playing';
  gameState.winningLine = null;

  // Create offscreen document for audio capture
  await ensureOffscreenDocument();

  // Get tab audio stream ID
  const streamId = await new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: activeTabId }, id => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(id);
    });
  });

  // Start audio capture in offscreen document
  const response = await chrome.runtime.sendMessage({ type: 'START_CAPTURE', streamId });
  if (!response?.ok) throw new Error('Gagal memulai audio capture: ' + (response?.error || 'unknown'));

  isCapturing = true;
  startKeepAlive();

  // Notify content script to show bingo board
  await chrome.tabs.sendMessage(activeTabId, {
    type: 'START_GAME',
    words: gameState.originalWords,
    matched: [...gameState.matched],
  });

  console.log('[service-worker] game started on tab', activeTabId);
}

function stopGame() {
  gameState.status = 'idle';
  gameState.winningLine = null;

  if (!isCapturing) return;

  chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' }).catch(() => {});
  chrome.offscreen.closeDocument().catch(() => {});

  if (activeTabId) {
    chrome.tabs.sendMessage(activeTabId, { type: 'STOP_GAME' }).catch(() => {});
  }

  activeTabId = null;
  isCapturing = false;
  processingChunk = false;
  stopKeepAlive();
  console.log('[service-worker] game stopped');
}

async function ensureOffscreenDocument() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existing.length > 0) return;
  await chrome.offscreen.createDocument({
    url: chrome.runtime.getURL('src/offscreen/offscreen.html'),
    reasons: ['USER_MEDIA'],
    justification: 'Capture tab audio for word detection bingo game',
  });
}

// ── Message Handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {

    case 'START_GAME':
      startGame(msg.words)
        .then(() => sendResponse({ ok: true }))
        .catch(err => sendResponse({ ok: false, error: err.message }));
      return true; // async response

    case 'STOP_GAME':
      stopGame();
      sendResponse({ ok: true });
      break;

    case 'AUDIO_CHUNK':
      // Process audio chunk — transcribe and match words
      if (gameState.status === 'playing' && msg.audioBase64 && !processingChunk) {
        processingChunk = true;
        transcribeAudio(msg.audioBase64)
          .then(text => {
            if (text && gameState.status === 'playing') {
              matchWords(text);
            }
          })
          .catch(err => console.error('[service-worker] chunk error:', err))
          .finally(() => { processingChunk = false; });
      }
      break;

    case 'GET_STATUS':
      sendResponse({
        status: gameState.status,
        matched: [...gameState.matched],
        words: gameState.originalWords,
        winningLine: gameState.winningLine,
      });
      break;

    case 'REQUEST_NEW_STREAM':
      // Offscreen doc lost its stream — provide fresh one
      if (activeTabId && isCapturing) {
        chrome.tabCapture.getMediaStreamId({ targetTabId: activeTabId }, (streamId) => {
          if (chrome.runtime.lastError) {
            console.error('[service-worker] failed to get new stream:', chrome.runtime.lastError.message);
            return;
          }
          chrome.runtime.sendMessage({ type: 'START_CAPTURE', streamId }).catch(() => {});
        });
      }
      break;
  }
});

// Wake service worker when port connects
chrome.runtime.onConnect.addListener(() => {
  console.log('[service-worker] woken by port connect');
});
