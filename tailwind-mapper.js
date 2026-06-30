/**
 * tailwind-mapper.js
 * Maps CSS property + value pairs to Tailwind classes.
 */

import fs from 'fs'
import path from 'path'

// ── Font Size ─────────────────────────────────────────────────
const FONT_SIZES = {
  '12px': 'text-xs', '14px': 'text-sm', '16px': 'text-base',
  '18px': 'text-lg', '20px': 'text-xl', '24px': 'text-2xl',
  '30px': 'text-3xl', '36px': 'text-4xl', '48px': 'text-5xl',
  '60px': 'text-6xl', '72px': 'text-7xl', '96px': 'text-8xl', '128px': 'text-9xl',
}
const FONT_SIZE_PREFIXES = ['text-xs','text-sm','text-base','text-lg','text-xl',
  'text-2xl','text-3xl','text-4xl','text-5xl','text-6xl','text-7xl','text-8xl','text-9xl']

// ── Font Weight ───────────────────────────────────────────────
const FONT_WEIGHTS = {
  '100': 'font-thin', '200': 'font-extralight', '300': 'font-light',
  '400': 'font-normal', '500': 'font-medium', '600': 'font-semibold',
  '700': 'font-bold', '800': 'font-extrabold', '900': 'font-black',
}
const FONT_WEIGHT_PREFIXES = ['font-thin','font-extralight','font-light','font-normal',
  'font-medium','font-semibold','font-bold','font-extrabold','font-black']

// ── Spacing ───────────────────────────────────────────────────
const SPACING_MAP = {
  '0px': '0', '4px': '1', '8px': '2', '12px': '3', '16px': '4',
  '20px': '5', '24px': '6', '28px': '7', '32px': '8', '36px': '9',
  '40px': '10', '44px': '11', '48px': '12', '56px': '14', '64px': '16',
  '80px': '20', '96px': '24', '128px': '32', '160px': '40', '192px': '48',
  '224px': '56', '256px': '64', '288px': '72', '320px': '80', '384px': '96',
}

// ── Border Radius ─────────────────────────────────────────────
const BORDER_RADIUS = {
  '0px': 'rounded-none', '2px': 'rounded-sm', '4px': 'rounded',
  '6px': 'rounded-md', '8px': 'rounded-lg', '12px': 'rounded-xl',
  '16px': 'rounded-2xl', '24px': 'rounded-3xl', '9999px': 'rounded-full',
}
const BORDER_RADIUS_PREFIXES = ['rounded-none','rounded-sm','rounded','rounded-md',
  'rounded-lg','rounded-xl','rounded-2xl','rounded-3xl','rounded-full']

// ── Line Height ───────────────────────────────────────────────
const LINE_HEIGHTS = {
  '1': 'leading-none', '1.25': 'leading-tight', '1.375': 'leading-snug',
  '1.5': 'leading-normal', '1.625': 'leading-relaxed', '2': 'leading-loose',
}
const LINE_HEIGHT_PREFIXES = ['leading-none','leading-tight','leading-snug',
  'leading-normal','leading-relaxed','leading-loose']

// ── Opacity ───────────────────────────────────────────────────
const OPACITY_MAP = {
  '0': 'opacity-0', '0.05': 'opacity-5', '0.1': 'opacity-10',
  '0.2': 'opacity-20', '0.25': 'opacity-25', '0.3': 'opacity-30',
  '0.4': 'opacity-40', '0.5': 'opacity-50', '0.6': 'opacity-60',
  '0.7': 'opacity-70', '0.75': 'opacity-75', '0.8': 'opacity-80',
  '0.9': 'opacity-90', '0.95': 'opacity-95', '1': 'opacity-100',
}
const OPACITY_PREFIXES = ['opacity-0','opacity-5','opacity-10','opacity-20','opacity-25',
  'opacity-30','opacity-40','opacity-50','opacity-60','opacity-70','opacity-75',
  'opacity-80','opacity-90','opacity-95','opacity-100']

// ── Main mapper ───────────────────────────────────────────────

export function cssToTailwind(property, value, currentClasses = []) {
  const classes = typeof currentClasses === 'string'
    ? currentClasses.split(' ').filter(Boolean)
    : currentClasses

  switch (property) {
    case 'fontSize': case 'font-size': {
      const tw = findNearest(FONT_SIZES, value)
      if (!tw) return null
      return { add: tw, remove: FONT_SIZE_PREFIXES.filter(p => classes.includes(p)) }
    }
    case 'fontWeight': case 'font-weight': {
      const tw = FONT_WEIGHTS[value]
      if (!tw) return null
      return { add: tw, remove: FONT_WEIGHT_PREFIXES.filter(p => classes.includes(p)) }
    }
    case 'lineHeight': case 'line-height': {
      const tw = LINE_HEIGHTS[value] || LINE_HEIGHTS[parseFloat(value).toFixed(2)]
      if (!tw) return null
      return { add: tw, remove: LINE_HEIGHT_PREFIXES.filter(p => classes.includes(p)) }
    }
    case 'borderRadius': case 'border-radius': {
      const tw = findNearest(BORDER_RADIUS, value)
      if (!tw) return null
      return { add: tw, remove: BORDER_RADIUS_PREFIXES.filter(p => classes.includes(p)) }
    }
    case 'opacity': {
      const tw = OPACITY_MAP[value] || OPACITY_MAP[parseFloat(value).toFixed(2)]
      if (!tw) return null
      return { add: tw, remove: OPACITY_PREFIXES.filter(p => classes.includes(p)) }
    }
    case 'paddingTop':    return spacingClass('pt', value, classes)
    case 'paddingRight':  return spacingClass('pr', value, classes)
    case 'paddingBottom': return spacingClass('pb', value, classes)
    case 'paddingLeft':   return spacingClass('pl', value, classes)
    case 'marginTop':     return spacingClass('mt', value, classes)
    case 'marginRight':   return spacingClass('mr', value, classes)
    case 'marginBottom':  return spacingClass('mb', value, classes)
    case 'marginLeft':    return spacingClass('ml', value, classes)
    case 'gap':           return spacingClass('gap', value, classes)
    default:              return null
  }
}

function spacingClass(prefix, value, classes) {
  const scale = findNearestSpacing(value)
  if (scale === null) return null
  const tw = `${prefix}-${scale}`
  const remove = classes.filter(c => c.startsWith(prefix + '-'))
  return { add: tw, remove }
}

function findNearest(map, value) {
  if (map[value]) return map[value]
  const px = parseFloat(value)
  if (isNaN(px)) return null
  let nearest = null, minDiff = Infinity
  for (const [k, v] of Object.entries(map)) {
    const diff = Math.abs(parseFloat(k) - px)
    if (diff < minDiff) { minDiff = diff; nearest = v }
  }
  return nearest
}

function findNearestSpacing(value) {
  const px = parseFloat(value)
  if (isNaN(px)) return null
  if (px === 0) return '0'
  let nearest = null, minDiff = Infinity
  for (const [k, v] of Object.entries(SPACING_MAP)) {
    const diff = Math.abs(parseFloat(k) - px)
    if (diff < minDiff) { minDiff = diff; nearest = v }
  }
  return minDiff <= 4 ? nearest : null
}

// ── Detect Tailwind ───────────────────────────────────────────

export function detectTailwind(root) {
  const configs = ['tailwind.config.js', 'tailwind.config.ts', 'tailwind.config.cjs']
  for (const config of configs) {
    try { if (fs.existsSync(path.join(root, config))) return true } catch {}
  }
  const cssFiles = ['styles/globals.css', 'src/index.css', 'src/globals.css', 'app/globals.css']
  for (const file of cssFiles) {
    try {
      const full = path.join(root, file)
      if (fs.existsSync(full) && fs.readFileSync(full, 'utf-8').includes('@tailwind')) return true
    } catch {}
  }
  return false
}

// ── Detect if element uses Tailwind ──────────────────────────

export function elementUsesTailwind(className) {
  if (!className) return false
  const twPatterns = [
    /^text-(xs|sm|base|lg|[2-9]xl)$/,
    /^font-(thin|light|normal|medium|semibold|bold|black|extralight|extrabold)$/,
    /^(p|m|px|py|mx|my|pt|pb|pl|pr|mt|mb|ml|mr|gap)-\d+$/,
    /^rounded/, /^leading-/, /^opacity-/,
  ]
  return className.split(' ').some(cls => twPatterns.some(p => p.test(cls)))
}
