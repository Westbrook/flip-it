import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const enReveRoot = process.env.EN_REVE_ROOT || '/tmp/en-reve';
const tokensEntry = resolve(enReveRoot, 'packages/tokens/dist/index.js');

const { colorFromHex, createThemePair, emitPropertyRegistrations, emitThemePairCSS, resolveTheme } =
  await import(pathToFileURL(tokensEntry).href);

const hex = (value) => ({ $type: 'color', $value: colorFromHex(value) });
const shadow = (hexColor, alpha, offsetX, offsetY, blur = 0, spread = 0) => ({
  $type: 'shadow',
  $value: {
    color: { ...colorFromHex(hexColor), alpha },
    offsetX: { value: offsetX, unit: 'px' },
    offsetY: { value: offsetY, unit: 'px' },
    blur: { value: blur, unit: 'px' },
    spread: { value: spread, unit: 'px' },
  },
});

const sharedTypographyAndShape = {
  border: {
    width: { $type: 'dimension', $value: { value: 2, unit: 'px' } },
    'invalid-width': { $type: 'dimension', $value: { value: 3, unit: 'px' } },
  },
  radius: {
    control: { $type: 'dimension', $value: { value: 4, unit: 'px' } },
    container: { $type: 'dimension', $value: { value: 8, unit: 'px' } },
    dialog: { $type: 'dimension', $value: { value: 10, unit: 'px' } },
    choice: { $type: 'dimension', $value: { value: 3, unit: 'px' } },
  },
  focus: {
    width: { $type: 'dimension', $value: { value: 3, unit: 'px' } },
    offset: { $type: 'dimension', $value: { value: 2, unit: 'px' } },
  },
  font: {
    body: {
      family: {
        $type: 'fontFamily',
        $value: ['Plus Jakarta Sans', 'system-ui', '-apple-system', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 0.96, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.55 },
      weight: { $type: 'fontWeight', $value: 500 },
    },
    ui: {
      family: {
        $type: 'fontFamily',
        $value: ['Plus Jakarta Sans', 'system-ui', '-apple-system', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 0.9, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.35 },
      weight: { $type: 'fontWeight', $value: 600 },
    },
    data: {
      family: {
        $type: 'fontFamily',
        $value: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      size: { $type: 'dimension', $value: { value: 0.82, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.4 },
      weight: { $type: 'fontWeight', $value: 600 },
    },
    metadata: {
      family: {
        $type: 'fontFamily',
        $value: ['Space Grotesk', 'system-ui', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 0.78, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.3 },
      weight: { $type: 'fontWeight', $value: 700 },
    },
    'heading-small': {
      family: {
        $type: 'fontFamily',
        $value: ['Space Grotesk', 'system-ui', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 1.125, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.2 },
      weight: { $type: 'fontWeight', $value: 700 },
      tracking: { $type: 'dimension', $value: { value: -0.015, unit: 'em' } },
    },
    'heading-medium': {
      family: {
        $type: 'fontFamily',
        $value: ['Space Grotesk', 'system-ui', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 1.55, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.12 },
      weight: { $type: 'fontWeight', $value: 700 },
      tracking: { $type: 'dimension', $value: { value: -0.025, unit: 'em' } },
    },
    'heading-large': {
      family: {
        $type: 'fontFamily',
        $value: ['Space Grotesk', 'system-ui', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 2.35, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.04 },
      weight: { $type: 'fontWeight', $value: 700 },
      tracking: { $type: 'dimension', $value: { value: -0.035, unit: 'em' } },
    },
    'label-strong': {
      weight: { $type: 'fontWeight', $value: 700 },
    },
    code: {
      family: {
        $type: 'fontFamily',
        $value: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  duration: {
    enter: { $type: 'duration', $value: { value: 180, unit: 'ms' } },
    exit: { $type: 'duration', $value: { value: 130, unit: 'ms' } },
    'focus-enter': { $type: 'duration', $value: { value: 120, unit: 'ms' } },
    'focus-exit': { $type: 'duration', $value: { value: 90, unit: 'ms' } },
  },
  motion: {
    'surface-offset': { $type: 'dimension', $value: { value: 12, unit: 'px' } },
  },
};

const lightTheme = resolveTheme({
  name: 'flip-blocky-light',
  mode: 'light',
  density: 'comfortable',
  source: {
    palette: {
      canvas: hex('#f3f5fc'),
      surface: hex('#ffffff'),
      'surface-subtle': hex('#e7ecfa'),
      'surface-raised': hex('#ffffff'),
      text: hex('#0e1326'),
      'text-muted': hex('#3f4b6e'),
      line: hex('#0e1326'),
      boundary: hex('#0e1326'),
      action: hex('#2563eb'),
      'on-action': hex('#ffffff'),
      brand: hex('#7c3aed'),
      'on-brand': hex('#ffffff'),
      selected: hex('#dbeafe'),
      focus: hex('#7c3aed'),
      'danger-text': hex('#be123c'),
      'warning-text': hex('#92400e'),
      'success-text': hex('#065f46'),
    },
    shadow: {
      overlay: shadow('#0e1326', 1, 4, 4),
      dialog: shadow('#0e1326', 1, 8, 8),
    },
    ...sharedTypographyAndShape,
    component: {
      card: {
        shadow: shadow('#0e1326', 1, 5, 5),
      },
      button: {
        shadow: shadow('#0e1326', 1, 3, 3),
      },
    },
  },
});

const darkTheme = resolveTheme({
  name: 'flip-blocky-dark',
  mode: 'dark',
  density: 'comfortable',
  source: {
    palette: {
      canvas: hex('#0b1020'),
      surface: hex('#141c33'),
      'surface-subtle': hex('#1d2847'),
      'surface-raised': hex('#18223d'),
      text: hex('#f8fafc'),
      'text-muted': hex('#cbd5e1'),
      line: hex('#4c5f8a'),
      boundary: hex('#60a5fa'),
      action: hex('#38bdf8'),
      'on-action': hex('#082f49'),
      brand: hex('#a78bfa'),
      'on-brand': hex('#1e1b4b'),
      selected: hex('#1e3a5f'),
      focus: hex('#fbbf24'),
      'danger-text': hex('#fda4af'),
      'warning-text': hex('#fcd34d'),
      'success-text': hex('#6ee7b7'),
    },
    shadow: {
      overlay: shadow('#020617', 1, 4, 4),
      dialog: shadow('#020617', 1, 8, 8),
    },
    ...sharedTypographyAndShape,
    component: {
      card: {
        shadow: shadow('#38bdf8', 0.35, 5, 5),
      },
      button: {
        shadow: shadow('#38bdf8', 0.4, 3, 3),
      },
    },
  },
});

const pair = createThemePair({ name: 'flip-blocky', light: lightTheme, dark: darkTheme });
const registrations = emitPropertyRegistrations(lightTheme);
const css = `/* Generated by scripts/generate-demo-theme.mjs via @en-reve/tokens (do not hand-edit) */\n${registrations}\n${emitThemePairCSS(pair, { scope: 'root' })}\n`;

const outPath = resolve(process.cwd(), 'demo/theme.css');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, css, 'utf8');

console.log(`Generated ${outPath} (${(css.length / 1024).toFixed(2)} kB)`);
console.log(`Light diagnostics: ${lightTheme.diagnostics.length}`);
for (const d of lightTheme.diagnostics)
  console.log('  [light]', d.code, d.tokens, d.measured ?? d.message);
console.log(`Dark diagnostics: ${darkTheme.diagnostics.length}`);
for (const d of darkTheme.diagnostics)
  console.log('  [dark]', d.code, d.tokens, d.measured ?? d.message);
