// offscreen.js — Captures tab audio and records in complete chunks for Groq Whisper
// Each chunk is a self-contained WebM file (stop+restart approach)

let mediaStream  = null;
let audioContext  = null;
let active        = false;
let chunkTimer    = null;
let currentRecorder = null;

const CHUNK_DURATION = 5000; // 5 seconds per chunk (complete file each time)

// ── Message Handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'START_CAPTURE') {
    startCapture(msg.streamId)
      .then(() => sendResponse({ ok: true }))
      .catch(err => {
        console.error('[offscreen] start error:', err);
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  }

  if (msg.type === 'STOP_CAPTURE') {
    stopCapture();
    sendResponse({ ok: true });
  }
});

// ── Audio Capture ────────────────────────────────────────────────────────────

async function startCapture(streamId) {
  if (active) stopCapture();
  active = true;

  // Get tab audio stream
  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  // Audio passthrough — user can still hear the video
  audioContext = new AudioContext();
  const source = audioContext.createMediaStreamSource(mediaStream);
  source.connect(audioContext.destination);

  // Start the recording cycle
  recordNextChunk();
  console.log('[offscreen] audio capture started (' + CHUNK_DURATION + 'ms chunks)');
}

// ── Chunk Recording (stop-restart cycle) ─────────────────────────────────────
// Each cycle creates a NEW MediaRecorder, records for CHUNK_DURATION,
// then stops it — producing a COMPLETE, self-contained WebM file.

function recordNextChunk() {
  if (!mediaStream || !active) return;

  // Determine MIME type
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : 'audio/webm';

  const recorder = new MediaRecorder(mediaStream, { mimeType });
  const chunks = [];
  currentRecorder = recorder;

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  recorder.onstop = async () => {
    currentRecorder = null;

    // Merge all data chunks into a single complete WebM blob
    if (chunks.length > 0 && active) {
      try {
        const completeBlob = new Blob(chunks, { type: mimeType });

        // Only send if blob has meaningful audio data (> 1KB)
        if (completeBlob.size > 1000) {
          const base64 = await blobToBase64(completeBlob);
          console.log('[offscreen] sending chunk:', Math.round(completeBlob.size / 1024) + 'KB');
          chrome.runtime.sendMessage({
            type: 'AUDIO_CHUNK',
            audioBase64: base64,
          }).catch(() => {});
        } else {
          console.log('[offscreen] chunk too small, skipping:', completeBlob.size, 'bytes');
        }
      } catch (err) {
        console.error('[offscreen] chunk error:', err);
      }
    }

    // Schedule next chunk recording
    if (active) {
      chunkTimer = setTimeout(() => recordNextChunk(), 200);
    }
  };

  recorder.onerror = (err) => {
    console.error('[offscreen] recorder error:', err);
    currentRecorder = null;
    // Retry after a delay
    if (active) {
      chunkTimer = setTimeout(() => recordNextChunk(), 1000);
    }
  };

  // Start recording
  recorder.start();

  // Stop after CHUNK_DURATION to produce a complete file
  chunkTimer = setTimeout(() => {
    if (recorder.state === 'recording') {
      recorder.stop();
    }
  }, CHUNK_DURATION);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result;
      const base64  = dataUrl.split(',')[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ── Cleanup ──────────────────────────────────────────────────────────────────

function stopCapture() {
  active = false;

  if (chunkTimer) {
    clearTimeout(chunkTimer);
    chunkTimer = null;
  }

  if (currentRecorder && currentRecorder.state !== 'inactive') {
    currentRecorder.stop();
    currentRecorder = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }

  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }

  console.log('[offscreen] stopped');
}
