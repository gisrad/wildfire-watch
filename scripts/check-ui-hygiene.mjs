import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = fileURLToPath(new URL('..', import.meta.url));
const FONTS_DIR = path.join(APP_ROOT, 'public', 'fonts');
const SRC_DIR = path.join(APP_ROOT, 'src');
const PAGES_DIR = path.join(SRC_DIR, 'pages');

const REQUIRED_FONTS = [
  'Newsreader-wght.woff2',
  'SchibstedGrotesk-wght.woff2',
  'IBMPlexMono-400.woff2',
  'IBMPlexMono-500.woff2'
];

const CHECKED_PAGES = ['index.astro', 'analisis.astro', '404.astro'];
const CHECKED_EXTS = new Set(['.astro', '.js', '.css']);
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const FORBIDDEN_PATTERNS = [
  { label: 'forbidden term (zona atas/bawah)', re: /\bzona\s+(?:atas|bawah)\b/i },
  { label: 'forbidden term (sadapan)', re: /\bsadapan\b/i }
];
const FIRMS_URL = 'https://firms.modaps.eosdis.nasa.gov/map/';

async function walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function rel(filePath) {
  return path.relative(APP_ROOT, filePath).replace(/\\/g, '/');
}

function findLineMatches(text, re) {
  const lines = text.split(/\r?\n/);
  const hits = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(re);
    if (match) hits.push({ line: i + 1, snippet: match[0] });
  }
  return hits;
}

async function main() {
  const errors = [];

  for (const font of REQUIRED_FONTS) {
    try {
      await access(path.join(FONTS_DIR, font));
    } catch {
      errors.push(`Missing font: public/fonts/${font}`);
    }
  }

  for (const page of CHECKED_PAGES) {
    const pagePath = path.join(PAGES_DIR, page);
    let content;
    try {
      content = await readFile(pagePath, 'utf8');
    } catch {
      errors.push(`Missing page: src/pages/${page}`);
      continue;
    }
    for (const hit of findLineMatches(content, /style="/)) {
      errors.push(`Inline style attribute in ${rel(pagePath)}:${hit.line}`);
    }
    if (page === 'index.astro' && !content.includes(FIRMS_URL)) {
      errors.push(`Missing NASA FIRMS link (${FIRMS_URL}) in ${rel(pagePath)}`);
    }
  }

  const srcFiles = (await walkFiles(SRC_DIR)).filter((f) => CHECKED_EXTS.has(path.extname(f).toLowerCase()));
  for (const filePath of srcFiles) {
    const content = await readFile(filePath, 'utf8');
    for (const hit of findLineMatches(content, EMOJI_RE)) {
      errors.push(`Emoji/dingbat in ${rel(filePath)}:${hit.line} (${hit.snippet})`);
    }
    for (const rule of FORBIDDEN_PATTERNS) {
      for (const hit of findLineMatches(content, rule.re)) {
        errors.push(`${rule.label} in ${rel(filePath)}:${hit.line} ("${hit.snippet}")`);
      }
    }
  }

  if (errors.length > 0) {
    console.error(`UI hygiene FAILED (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  console.log('UI hygiene PASSED');
}

main().catch((err) => {
  console.error('UI hygiene check crashed:', err);
  process.exit(1);
});
