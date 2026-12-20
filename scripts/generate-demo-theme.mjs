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
    width: { $type: 'dimension', $value: { value: 1, unit: 'px' } },
    'invalid-width': { $type: 'dimension', $value: { value: 2, unit: 'px' } },
  },
  radius: {
    control: { $type: 'dimension', $value: { value: 2, unit: 'px' } },
    container: { $type: 'dimension', $value: { value: 0, unit: 'px' } },
    dialog: { $type: 'dimension', $value: { value: 0, unit: 'px' } },
    choice: { $type: 'dimension', $value: { value: 0, unit: 'px' } },
  },
  focus: {
    width: { $type: 'dimension', $value: { value: 2, unit: 'px' } },
    offset: { $type: 'dimension', $value: { value: 2, unit: 'px' } },
  },
  font: {
    body: {
      family: {
        $type: 'fontFamily',
        $value: ['Plus Jakarta Sans', 'system-ui', '-apple-system', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 0.95, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.55 },
      weight: { $type: 'fontWeight', $value: 500 },
    },
    ui: {
      family: {
        $type: 'fontFamily',
        $value: ['Plus Jakarta Sans', 'system-ui', '-apple-system', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 0.875, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.35 },
      weight: { $type: 'fontWeight', $value: 600 },
    },
    data: {
      family: {
        $type: 'fontFamily',
        $value: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      size: { $type: 'dimension', $value: { value: 0.8125, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.4 },
      weight: { $type: 'fontWeight', $value: 500 },
    },
    metadata: {
      family: {
        $type: 'fontFamily',
        $value: ['Space Grotesk', 'system-ui', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 0.75, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.3 },
      weight: { $type: 'fontWeight', $value: 600 },
    },
    'heading-small': {
      family: {
        $type: 'fontFamily',
        $value: ['Space Grotesk', 'system-ui', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 1.0625, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.2 },
      weight: { $type: 'fontWeight', $value: 600 },
      tracking: { $type: 'dimension', $value: { value: -0.02, unit: 'em' } },
    },
    'heading-medium': {
      family: {
        $type: 'fontFamily',
        $value: ['Space Grotesk', 'system-ui', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 1.5, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.12 },
      weight: { $type: 'fontWeight', $value: 600 },
      tracking: { $type: 'dimension', $value: { value: -0.03, unit: 'em' } },
    },
    'heading-large': {
      family: {
        $type: 'fontFamily',
        $value: ['Space Grotesk', 'system-ui', 'sans-serif'],
      },
      size: { $type: 'dimension', $value: { value: 2.5, unit: 'rem' } },
      'line-height': { $type: 'number', $value: 1.02 },
      weight: { $type: 'fontWeight', $value: 700 },
      tracking: { $type: 'dimension', $value: { value: -0.04, unit: 'em' } },
    },
    'label-strong': {
      weight: { $type: 'fontWeight', $value: 600 },
    },
    code: {
      family: {
        $type: 'fontFamily',
        $value: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  duration: {
    enter: { $type: 'duration', $value: { value: 340, unit: 'ms' } },
    exit: { $type: 'duration', $value: { value: 220, unit: 'ms' } },
    'focus-enter': { $type: 'duration', $value: { value: 120, unit: 'ms' } },
    'focus-exit': { $type: 'duration', $value: { value: 90, unit: 'ms' } },
  },
  motion: {
    'surface-offset': { $type: 'dimension', $value: { value: 12, unit: 'px' } },
  },
};

const lightTheme = resolveTheme({
  name: 'flip-arch-light',
  mode: 'light',
  density: 'comfortable',
  source: {
    palette: {
      canvas: hex('#ffffff'),
      surface: hex('#ffffff'),
      'surface-subtle': hex('#f3f5f9'),
      'surface-raised': hex('#ffffff'),
      text: hex('#0b1020'),
      'text-muted': hex('#475569'),
      line: hex('#d5dbe8'),
      boundary: hex('#0b1020'),
      action: hex('#1d4ed8'),
      'on-action': hex('#ffffff'),
      brand: hex('#1d4ed8'),
      'on-brand': hex('#ffffff'),
      selected: hex('#e8eefc'),
      focus: hex('#1d4ed8'),
      'danger-text': hex('#be123c'),
      'warning-text': hex('#92400e'),
      'success-text': hex('#065f46'),
    },
    shadow: {
      overlay: shadow('#0b1020', 0.14, 0, 12, 32, -8),
      dialog: shadow('#0b1020', 0.24, 0, 24, 64, -16),
    },
    ...sharedTypographyAndShape,
    component: {
      card: {
        shadow: shadow('#0b1020', 0, 0, 0, 0, 0),
      },
      button: {
        shadow: shadow('#0b1020', 0, 0, 0, 0, 0),
      },
    },
  },
});

const darkTheme = resolveTheme({
  name: 'flip-arch-dark',
  mode: 'dark',
  density: 'comfortable',
  source: {
    palette: {
      canvas: hex('#080c17'),
      surface: hex('#0d1323'),
      'surface-subtle': hex('#131c33'),
      'surface-raised': hex('#11192e'),
      text: hex('#f1f5f9'),
      'text-muted': hex('#94a3b8'),
      line: hex('#22304f'),
      boundary: hex('#3b4e78'),
      action: hex('#38bdf8'),
      'on-action': hex('#081826'),
      brand: hex('#38bdf8'),
      'on-brand': hex('#081826'),
      selected: hex('#162440'),
      focus: hex('#fbbf24'),
      'danger-text': hex('#fda4af'),
      'warning-text': hex('#fcd34d'),
      'success-text': hex('#6ee7b7'),
    },
    shadow: {
      overlay: shadow('#000000', 0.52, 0, 12, 36, -8),
      dialog: shadow('#000000', 0.72, 0, 28, 72, -12),
    },
    ...sharedTypographyAndShape,
    component: {
      card: {
        shadow: shadow('#000000', 0, 0, 0, 0, 0),
      },
      button: {
        shadow: shadow('#000000', 0, 0, 0, 0, 0),
      },
    },
  },
});

const pair = createThemePair({
  name: 'flip-arch',
  light: lightTheme,
  dark: darkTheme,
});

const css = [
  '/* Generated by scripts/generate-demo-theme.mjs via @en-reve/tokens */',
  emitPropertyRegistrations(lightTheme),
  emitThemePairCSS(pair, {
    selector: ':root',
    includeAppearanceAttr: true,
    includeSystemPreference: true,
  }),
].join('\n\n');

const outPath = resolve(process.cwd(), 'demo/theme.css');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, css, 'utf8');

console.log(`Generated ${outPath} (${(Buffer.byteLength(css, 'utf8') / 1024).toFixed(2)} kB)`);
console.log(`Light diagnostics: ${lightTheme.diagnostics.length}`);
console.log(`Dark diagnostics: ${darkTheme.diagnostics.length}`);
for (const diag of [...lightTheme.diagnostics, ...darkTheme.diagnostics]) {
  console.log(`  [${diag.severity}] ${diag.code}: ${diag.message}`);
}
