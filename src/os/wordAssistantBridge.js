// Bridge connecting ONLY WinBox Word ('word95') and WinBox Pad ('wordpad')
// windows with the WinBox Office Assistant Gemini Word pipeline.

const registry = new Map();
const listeners = new Set();

export function notifyWordAssistantChange(winId = null) {
  for (const fn of listeners) {
    try {
      fn(winId);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function registerWordAssistantTarget(winId, api) {
  if (!winId || !api) return () => {};
  registry.set(winId, api);
  notifyWordAssistantChange(winId);
  return () => {
    if (registry.get(winId) === api) {
      registry.delete(winId);
      notifyWordAssistantChange(winId);
    }
  };
}

export function getWordAssistantTarget(winId) {
  if (!winId) return null;
  return registry.get(winId) || null;
}

export function subscribeWordAssistant(fn) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
