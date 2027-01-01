export const STORAGE_KEY = 'tb_fire_theme';

const VALID_THEMES = new Set(['dark', 'light']);
const THEME_COLORS = {
  dark: '#141413',
  light: '#fff8f4',
};

let activeSelector = '[data-theme-toggle]';
const boundButtons = new WeakSet();

function normalizeTheme(value) {
  return VALID_THEMES.has(value) ? value : 'dark';
}

export function getTheme() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (VALID_THEMES.has(stored)) {
      return stored;
    }
  } catch {
    // Ignore storage access errors (private mode, blocked storage, etc.)
  }
  return 'dark';
}

function updateToggleButton(button, theme) {
  const isLight = theme === 'light';
  button.setAttribute('aria-pressed', String(isLight));

  const labelEl = button.querySelector('.theme-label');
  if (labelEl) {
    labelEl.textContent = isLight ? 'Obsidian' : 'Newsprint';
  }

  const sunIcon = button.querySelector('.ico-sun');
  if (sunIcon) {
    sunIcon.toggleAttribute('hidden', isLight);
  }

  const moonIcon = button.querySelector('.ico-moon');
  if (moonIcon) {
    moonIcon.toggleAttribute('hidden', !isLight);
  }
}

export function applyTheme(theme) {
  const next = normalizeTheme(theme);

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = next;

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', THEME_COLORS[next]);
    }

    const buttons = document.querySelectorAll(activeSelector);
    for (const button of buttons) {
      updateToggleButton(button, next);
    }
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Ignore storage write errors
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fire-theme-change', { detail: { theme: next } }));
  }

  return next;
}

export function toggleTheme() {
  const current =
    typeof document !== 'undefined' && VALID_THEMES.has(document.documentElement.dataset.theme)
      ? document.documentElement.dataset.theme
      : getTheme();
  return applyTheme(current === 'dark' ? 'light' : 'dark');
}

export function initTheme(buttonSelector = '[data-theme-toggle]') {
  activeSelector = buttonSelector || '[data-theme-toggle]';
  const current = applyTheme(getTheme());

  if (typeof document !== 'undefined') {
    const buttons = document.querySelectorAll(activeSelector);
    for (const button of buttons) {
      if (boundButtons.has(button)) continue;
      button.addEventListener('click', () => {
        toggleTheme();
      });
      boundButtons.add(button);
    }
  }

  return current;
}
