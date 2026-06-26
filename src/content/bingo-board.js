// bingo-board.js — Content script for Word Bingo overlay on YouTube
// Displays 3×3 bingo board, tracks word matches, shows win animation

console.log('[bingo] content script loaded');

// ── Utility ──────────────────────────────────────────────────────────────────

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── State ────────────────────────────────────────────────────────────────────

let panel        = null;
let gridEl       = null;
let transcriptEl = null;
let counterEl    = null;
let dotEl        = null;
let gameWords    = [];
let gameMatched  = new Array(9).fill(false);
let hasWon       = false;

const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

// ── Panel Creation ───────────────────────────────────────────────────────────

function createPanel(words, matched) {
  if (panel) return;

  gameWords   = words;
  gameMatched = matched || new Array(9).fill(false);
  hasWon      = false;

  panel = document.createElement('div');
  panel.id = 'bingo-panel';

  panel.innerHTML = [
    '<div id="bingo-header">',
      '<div class="bingo-header-left">',
        '<span class="bingo-dot" id="bingo-dot"></span>',
        '<span class="bingo-title">Word Bingo</span>',
      '</div>',
      '<div class="bingo-header-right">',
        '<span class="bingo-counter" id="bingo-counter">0/9</span>',
        '<button class="bingo-close" id="bingo-close">✕</button>',
      '</div>',
    '</div>',
    '<div id="bingo-grid-container">',
      '<div id="bingo-grid"></div>',
    '</div>',
    '<div id="bingo-transcript-section">',
      '<div class="bingo-transcript-label">Transcript</div>',
      '<div class="bingo-transcript" id="bingo-transcript">Menunggu audio...</div>',
    '</div>',
  ].join('');

  document.body.appendChild(panel);

  // Cache elements
  gridEl       = panel.querySelector('#bingo-grid');
  transcriptEl = panel.querySelector('#bingo-transcript');
  counterEl    = panel.querySelector('#bingo-counter');
  dotEl        = panel.querySelector('#bingo-dot');

  // Populate grid cells
  for (let i = 0; i < 9; i++) {
    const cell = document.createElement('div');
    cell.className = 'bingo-cell';
    cell.dataset.index = i;
    cell.innerHTML =
      '<span class="bingo-cell-word">' + escapeHtml(words[i] || '') + '</span>' +
      '<span class="bingo-cell-check">✓</span>';
    if (matched[i]) cell.classList.add('bingo-cell--matched');
    gridEl.appendChild(cell);
  }

  // Close button
  panel.querySelector('#bingo-close').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_GAME' });
    removePanel();
  });

  // Make panel draggable
  makeDraggable(panel, panel.querySelector('#bingo-header'));

  updateCounter();
}

// ── Panel Removal ────────────────────────────────────────────────────────────

function removePanel() {
  if (panel) {
    panel.remove();
    panel        = null;
    gridEl       = null;
    transcriptEl = null;
    counterEl    = null;
    dotEl        = null;
    hasWon       = false;
  }
}

// ── Counter ──────────────────────────────────────────────────────────────────

function updateCounter() {
  if (!counterEl) return;
  const count = gameMatched.filter(Boolean).length;
  counterEl.textContent = count + '/9';
  if (count > 0) counterEl.style.color = '#4ade80';
}

// ── Cell Match ───────────────────────────────────────────────────────────────

function markCell(index) {
  if (!gridEl) return;
  const cell = gridEl.children[index];
  if (!cell || cell.classList.contains('bingo-cell--matched')) return;

  cell.classList.add('bingo-cell--matched');
  gameMatched[index] = true;
  updateCounter();
}

// ── Win Celebration ──────────────────────────────────────────────────────────

function showWin(winningLine) {
  if (!panel || !gridEl || hasWon) return;
  hasWon = true;

  // Stop the pulsing dot
  if (dotEl) {
    dotEl.style.background = '#fbbf24';
    dotEl.style.animation = 'bingo-pulse 0.6s ease-in-out infinite';
  }

  // Mark winning cells with special class
  winningLine.forEach(i => {
    const cell = gridEl.children[i];
    if (cell) cell.classList.add('bingo-cell--winning');
  });

  // Draw winning line (SVG overlay)
  requestAnimationFrame(() => drawWinLine(winningLine));

  // Show BINGO banner
  const banner = document.createElement('div');
  banner.className = 'bingo-win-banner';
  banner.innerHTML =
    '<div class="bingo-win-text">🎉 BINGO! 🎉</div>' +
    '<div class="bingo-win-sub">Selamat, kamu menang!</div>';

  const gridContainer = panel.querySelector('#bingo-grid-container');
  gridContainer.insertAdjacentElement('beforebegin', banner);

  // Confetti burst
  createConfetti();
}

// ── Win Line SVG ─────────────────────────────────────────────────────────────

function drawWinLine(line) {
  if (!gridEl) return;

  const gridContainer = panel.querySelector('#bingo-grid-container');
  const gridRect      = gridEl.getBoundingClientRect();
  const containerRect = gridContainer.getBoundingClientRect();

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('bingo-win-line-svg');
  svg.setAttribute('width', gridRect.width);
  svg.setAttribute('height', gridRect.height);
  svg.style.position = 'absolute';
  svg.style.top  = (gridRect.top  - containerRect.top) + 'px';
  svg.style.left = (gridRect.left - containerRect.left) + 'px';
  svg.style.pointerEvents = 'none';
  svg.style.zIndex = '10';

  // Gradient definition
  const defs     = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
  gradient.id = 'bingo-win-gradient-' + line.join('');
  gradient.setAttribute('x1', '0%');
  gradient.setAttribute('y1', '0%');
  gradient.setAttribute('x2', '100%');
  gradient.setAttribute('y2', '100%');

  const stop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
  stop1.setAttribute('offset', '0%');
  stop1.setAttribute('stop-color', '#4ade80');
  const stop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
  stop2.setAttribute('offset', '100%');
  stop2.setAttribute('stop-color', '#22d3ee');

  gradient.appendChild(stop1);
  gradient.appendChild(stop2);
  defs.appendChild(gradient);
  svg.appendChild(defs);

  // Calculate line coordinates (center of first and last winning cell)
  const startCell = gridEl.children[line[0]].getBoundingClientRect();
  const endCell   = gridEl.children[line[2]].getBoundingClientRect();

  const x1 = startCell.left + startCell.width  / 2 - gridRect.left;
  const y1 = startCell.top  + startCell.height / 2 - gridRect.top;
  const x2 = endCell.left   + endCell.width    / 2 - gridRect.left;
  const y2 = endCell.top    + endCell.height   / 2 - gridRect.top;

  const lineEl = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  lineEl.setAttribute('x1', x1);
  lineEl.setAttribute('y1', y1);
  lineEl.setAttribute('x2', x2);
  lineEl.setAttribute('y2', y2);
  lineEl.setAttribute('stroke', 'url(#bingo-win-gradient-' + line.join('') + ')');
  lineEl.setAttribute('stroke-width', '4');
  lineEl.setAttribute('stroke-linecap', 'round');
  lineEl.classList.add('bingo-win-line');

  svg.appendChild(lineEl);
  gridContainer.style.position = 'relative';
  gridContainer.appendChild(svg);
}

// ── Confetti ─────────────────────────────────────────────────────────────────

function createConfetti() {
  if (!panel) return;

  const container = document.createElement('div');
  container.className = 'bingo-confetti-container';

  const colors = ['#4ade80', '#22d3ee', '#fbbf24', '#f87171', '#a78bfa', '#fb923c', '#f472b6'];

  for (let i = 0; i < 60; i++) {
    const p = document.createElement('div');
    p.className = 'bingo-confetti';
    p.style.left            = Math.random() * 100 + '%';
    p.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    p.style.animationDelay    = (Math.random() * 2) + 's';
    p.style.animationDuration = (2.5 + Math.random() * 3) + 's';

    const size = 4 + Math.random() * 7;
    p.style.width  = size + 'px';
    p.style.height = size + 'px';

    if (Math.random() > 0.5) p.style.borderRadius = '50%';
    if (Math.random() > 0.7) p.style.borderRadius = '2px';

    container.appendChild(p);
  }

  panel.appendChild(container);

  // Remove confetti after animation completes
  setTimeout(() => { if (container.parentNode) container.remove(); }, 6000);
}

// ── Transcript Display ───────────────────────────────────────────────────────

function updateTranscript(text, matchedWords) {
  if (!transcriptEl) return;

  let html = escapeHtml(text);

  // Highlight matched words
  if (matchedWords && matchedWords.length > 0) {
    for (const word of matchedWords) {
      // Escape special regex chars in the word
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex   = new RegExp('(' + escaped + ')', 'gi');
      html = html.replace(regex, '<span class="bingo-highlight">$1</span>');
    }
  }

  transcriptEl.innerHTML = html;
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

// ── Error Toast ──────────────────────────────────────────────────────────────

function showError(message) {
  if (!panel) return;

  // Remove existing toast
  const existing = panel.querySelector('.bingo-error-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = 'bingo-error-toast';
  toast.innerHTML =
    '<span class="bingo-error-icon">⚠</span>' +
    '<span class="bingo-error-msg">' + escapeHtml(message) + '</span>' +
    '<button class="bingo-error-close">✕</button>';

  toast.querySelector('.bingo-error-close').addEventListener('click', () => toast.remove());

  const header = panel.querySelector('#bingo-header');
  header.insertAdjacentElement('afterend', toast);

  // Auto-dismiss after 6 seconds
  setTimeout(() => { if (toast.parentNode) toast.remove(); }, 6000);
}

// ── Draggable Panel ──────────────────────────────────────────────────────────

function makeDraggable(panel, handle) {
  let isDragging = false;
  let startX, startY, startLeft, startTop;

  handle.addEventListener('mousedown', (e) => {
    if (e.target.classList.contains('bingo-close')) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    const rect = panel.getBoundingClientRect();
    startLeft = rect.left;
    startTop  = rect.top;
    handle.style.cursor = 'grabbing';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    panel.style.right = 'unset';
    panel.style.left  = Math.max(0, startLeft + e.clientX - startX) + 'px';
    panel.style.top   = Math.max(0, startTop  + e.clientY - startY) + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
      handle.style.cursor = 'grab';
    }
  });
}

// ── Message Listener ─────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg) => {
  switch (msg.type) {

    case 'START_GAME':
      createPanel(msg.words, msg.matched);
      break;

    case 'STOP_GAME':
      removePanel();
      break;

    case 'WORD_MATCHED':
      if (msg.newMatches && msg.newMatches.length > 0) {
        msg.newMatches.forEach(i => markCell(i));
      }
      break;

    case 'BINGO_WIN':
      // Ensure all matched cells are marked
      if (msg.matched) {
        msg.matched.forEach((m, i) => { if (m) markCell(i); });
      }
      if (msg.winningLine) {
        showWin(msg.winningLine);
      }
      break;

    case 'TRANSCRIPT_UPDATE':
      updateTranscript(msg.text, msg.matchedWords);
      break;

    case 'GAME_ERROR':
      showError(msg.message || 'Terjadi kesalahan.');
      break;
  }
});
