import { detectCapabilities, requestSensorPermission } from '../src/index.js';

const statusEl = document.getElementById('status');
const capsEl = document.getElementById('capabilities');
const enableBtn = document.getElementById('enable-btn');

const caps = detectCapabilities();
if (capsEl) {
  capsEl.textContent = JSON.stringify(caps, null, 2);
}
if (statusEl) {
  statusEl.textContent = 'Shell ready — Phase 2 implementation in progress.';
}

enableBtn?.addEventListener('click', async () => {
  const result = await requestSensorPermission();
  if (statusEl) {
    statusEl.textContent = result.ok
      ? 'Permission granted.'
      : `Error (${result.error.code}): ${result.error.message}`;
  }
});
