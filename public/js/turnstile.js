// Cloudflare Turnstile: invisible for most people, a quick check only when Cloudflare is unsure.
let siteKey = '';
let loading;

export function setSiteKey(key) {
  siteKey = key;
}

function load() {
  if (window.turnstile) return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        loading = undefined;
        reject(new Error('turnstile'));
      };
      document.head.append(script);
    });
  }
  return loading;
}

/** Warm up the script in the background so the first submit is fast. */
export function preloadTurnstile() {
  load().catch(() => undefined);
}

export async function getTurnstileToken(action) {
  if (!siteKey) throw new Error('A verificação anti-robô não está disponível.');
  try {
    await load();
  } catch {
    throw new Error('Não foi possível carregar a verificação anti-robô. Verifica a ligação.');
  }
  const host = document.getElementById('turnstile-host');
  const container = document.createElement('div');
  host.append(container);

  return new Promise((resolve, reject) => {
    let widgetId;
    const finish = (fn, value) => {
      host.classList.add('idle');
      try {
        window.turnstile.remove(widgetId);
      } catch {
        // already removed
      }
      container.remove();
      fn(value);
    };
    widgetId = window.turnstile.render(container, {
      sitekey: siteKey,
      action,
      execution: 'execute',
      appearance: 'interaction-only',
      theme: 'dark',
      callback: (token) => finish(resolve, token),
      'error-callback': () => finish(reject, new Error('A verificação anti-robô falhou. Tenta outra vez.')),
      'timeout-callback': () => finish(reject, new Error('A verificação anti-robô expirou. Tenta outra vez.')),
      'before-interactive-callback': () => {
        host.classList.remove('idle');
      },
      'after-interactive-callback': () => {
        host.classList.add('idle');
      },
    });
    window.turnstile.execute(container);
  });
}
