// popup.js — Word Bingo game setup and control

const toggleBtn  = document.getElementById('toggleBtn');
const statusEl   = document.getElementById('status');
const groqKeyEl  = document.getElementById('groqKey');
const keyHint    = document.getElementById('keyHint');

let isActive = false;

// ── Load saved data ──────────────────────────────────────────────────────────

chrome.storage.local.get(['groqKey', 'bingoWords'], (data) => {
  if (data.groqKey) {
    groqKeyEl.value = data.groqKey;
    groqKeyEl.classList.add('saved');
  }
  if (data.bingoWords && Array.isArray(data.bingoWords)) {
    data.bingoWords.forEach((word, i) => {
      const input = document.getElementById('word' + i);
      if (input && word) {
        input.value = word;
        input.classList.add('filled');
      }
    });
  }
  updateUI();
});

// ── Key handling ─────────────────────────────────────────────────────────────

groqKeyEl.addEventListener('input', () => {
  groqKeyEl.classList.remove('saved');
  updateUI();
});

groqKeyEl.addEventListener('change', () => {
  chrome.storage.local.set({ groqKey: groqKeyEl.value.trim() });
  groqKeyEl.classList.add('saved');
  updateUI();
});

// ── Word input handling ──────────────────────────────────────────────────────

document.querySelectorAll('.word-input').forEach(input => {
  input.addEventListener('input', () => {
    input.classList.toggle('filled', input.value.trim().length > 0);
    saveWords();
    updateUI();
  });
});

function saveWords() {
  const words = getWords();
  chrome.storage.local.set({ bingoWords: words });
}

function getWords() {
  const words = [];
  for (let i = 0; i < 9; i++) {
    words.push(document.getElementById('word' + i).value.trim());
  }
  return words;
}

// ── UI update ────────────────────────────────────────────────────────────────

function updateUI() {
  const words = getWords();
  const filledCount = words.filter(w => w.length > 0).length;
  const hasKey = groqKeyEl.value.trim().length > 0;

  if (!hasKey) {
    keyHint.textContent = 'Masukkan Groq API key untuk mulai.';
    keyHint.className = 'key-hint';
    toggleBtn.disabled = !isActive;
  } else if (filledCount < 9) {
    keyHint.textContent = filledCount + '/9 kata diisi.';
    keyHint.className = 'key-hint';
    toggleBtn.disabled = !isActive;
  } else {
    keyHint.textContent = 'Siap bermain! 🎯';
    keyHint.className = 'key-hint ok';
    toggleBtn.disabled = false;
  }
}

// ── Status check on popup open ───────────────────────────────────────────────

chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (res) => {
  if (chrome.runtime.lastError) return;
  if (res && (res.status === 'playing' || res.status === 'won')) {
    setActive(true);
    if (res.status === 'won') {
      statusEl.textContent = '🎉 BINGO!';
      statusEl.className = 'status won';
    }
  }
});

function setActive(active) {
  isActive = active;
  toggleBtn.textContent = active ? '⏹ Berhenti' : '🎲 Mulai Bingo';
  toggleBtn.className   = 'toggle-btn' + (active ? ' active' : '');
  toggleBtn.disabled    = false;
  statusEl.textContent  = active ? 'Mendengarkan...' : 'Menunggu...';
  statusEl.className    = 'status' + (active ? ' active' : '');

  // Disable inputs while playing
  document.querySelectorAll('.word-input').forEach(el => el.disabled = active);
  groqKeyEl.disabled = active;

  if (!active) updateUI();
}

// ── Toggle game ──────────────────────────────────────────────────────────────

toggleBtn.addEventListener('click', async () => {
  if (isActive) {
    chrome.runtime.sendMessage({ type: 'STOP_GAME' });
    setActive(false);
    return;
  }

  const words = getWords();
  const key   = groqKeyEl.value.trim();

  if (!key) {
    keyHint.textContent = 'API key harus diisi!';
    keyHint.className = 'key-hint error';
    return;
  }

  if (words.filter(w => w).length < 9) {
    keyHint.textContent = 'Semua 9 kata harus diisi!';
    keyHint.className = 'key-hint error';
    return;
  }

  // Check duplicates
  const lowerSet = new Set(words.map(w => w.toLowerCase()));
  if (lowerSet.size < 9) {
    keyHint.textContent = 'Kata tidak boleh duplikat!';
    keyHint.className = 'key-hint error';
    return;
  }

  // Save and start
  await new Promise(r => chrome.storage.local.set({ groqKey: key, bingoWords: words }, r));

  toggleBtn.disabled = true;
  keyHint.textContent = 'Memulai...';
  keyHint.className = 'key-hint';

  chrome.runtime.sendMessage({ type: 'START_GAME', words }, (res) => {
    if (chrome.runtime.lastError) {
      keyHint.textContent = 'Error: ' + chrome.runtime.lastError.message;
      keyHint.className = 'key-hint error';
      toggleBtn.disabled = false;
      return;
    }
    if (res?.ok) {
      setActive(true);
    } else {
      keyHint.textContent = 'Gagal: ' + (res?.error || 'unknown error');
      keyHint.className = 'key-hint error';
      toggleBtn.disabled = false;
    }
  });
});
