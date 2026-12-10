const installButton = document.getElementById('installBtn');
const installDialog = document.getElementById('installDialog');
const installFeedback = document.getElementById('installFeedback');
const updateButton = document.getElementById('updateBtn');
let installPrompt = null;
let registration = null;
let updateRequested = false;
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const syncInstallButton = () => { installButton.hidden = standalone(); };
function feedback(message) {
  installFeedback.hidden = false;
  installFeedback.textContent = message;
}
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  syncInstallButton();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installButton.hidden = true;
  if (installDialog.open) installDialog.close();
});
installButton.addEventListener('click', async () => {
  if (!installPrompt) {
    feedback(navigator.onLine ? 'Install from your browser to keep Bottle Compass on your home screen.' : 'The app shell is available offline. Connect to the internet to finish installation.');
    installDialog.showModal();
    return;
  }
  const prompt = installPrompt;
  installPrompt = null;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === 'accepted') installButton.hidden = true;
  } catch {
    feedback('Use your browser’s install menu, or follow the steps below.');
    installDialog.showModal();
  }
});
document.getElementById('closeInstallBtn').addEventListener('click', () => installDialog.close());
window.matchMedia('(display-mode: standalone)').addEventListener?.('change', syncInstallButton);
syncInstallButton();

if ('serviceWorker' in navigator && window.isSecureContext) {
  const offerUpdate = () => { updateButton.hidden = !registration?.waiting; };
  updateButton.addEventListener('click', () => {
    if (!registration?.waiting) return;
    updateRequested = true;
    updateButton.disabled = true;
    updateButton.textContent = 'Updating…';
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateRequested) window.location.reload();
  });
  const register = async () => {
    try {
      registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      offerUpdate();
      registration.addEventListener('updatefound', () => {
        registration.installing?.addEventListener('statechange', offerUpdate);
      });
    } catch {
      // The online app remains usable when storage or service workers are blocked.
      feedback('Offline installation is unavailable in this browser. Open in Safari or Chrome and try again.');
    }
  };
  if (document.readyState === 'complete') void register();
  else window.addEventListener('load', () => void register(), { once: true });
}
window.addEventListener('offline', () => {
  const status = document.getElementById('appStatus');
  status.textContent = 'You’re offline. The app and demo still work; live store searches need an internet connection.';
  status.dataset.error = 'true';
});
window.addEventListener('online', () => {
  const status = document.getElementById('appStatus');
  status.textContent = 'Back online. Use your location or search again to refresh nearby stores.';
  status.dataset.error = 'false';
});
