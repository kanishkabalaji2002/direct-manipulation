#!/usr/bin/env node
/**
 * inspector-server.js
 * 
 * Standalone file-writer server. Run this alongside ANY dev server —
 * Vite, Next.js, Remix, Astro, whatever.
 * 
 * Usage:
 *   node inspector-server.js
 *   node inspector-server.js --root /path/to/your/project
 *   node inspector-server.js --port 9124
 */

import { WebSocketServer } from 'ws'
import fs from 'fs'
import path from 'path'
import { cssToTailwind, detectTailwind, elementUsesTailwind } from './tailwind-mapper.js'

const args = process.argv.slice(2)
const getArg = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : null
}

const PORT = parseInt(getArg('--port') || '9123')
const ROOT = getArg('--root') || process.cwd()

console.log(`\n  ✦ Inspector file-writer server`)
console.log(`  Root: ${ROOT}`)
console.log(`  Port: ${PORT}`)

const IS_TAILWIND = detectTailwind(ROOT)
console.log(`  Tailwind: ${IS_TAILWIND ? '✓ detected' : '✗ not detected'}\n`)

const wss = new WebSocketServer({ port: PORT })

wss.on('connection', (socket) => {
  console.log('  [inspector] browser connected')

  socket.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString())

      if (msg.type === 'APPLY_STYLE') {
        const { selector, property, value, currentClasses } = msg
        const cssProp = property.replace(/([A-Z])/g, '-$1').toLowerCase()

        // If Tailwind project and element has Tailwind classes, try class swapping
        if (IS_TAILWIND && currentClasses && elementUsesTailwind(currentClasses)) {
          const twChange = cssToTailwind(property, value, currentClasses)
          if (twChange) {
            const result = swapTailwindClass(selector, twChange.add, twChange.remove, ROOT)
            if (result) {
              console.log(`  ✦ [tailwind] +${twChange.add} -[${twChange.remove.join(',')}]`)
              console.log(`    → ${result}\n`)
              socket.send(JSON.stringify({
                type: 'CLASS_SWAPPED',
                file: result, selector,
                add: twChange.add,
                remove: twChange.remove
              }))
              return
            }
          }
        }

        // Fallback: write to inspector-overrides.css
        const fallback = findOrCreateOverrides(ROOT)
        appendRule(fallback, selector, cssProp, value)
        const relPath = path.relative(ROOT, fallback)
        console.log(`  ✦ ${selector} { ${cssProp}: ${value} }`)
        console.log(`    → ${relPath}\n`)
        socket.send(JSON.stringify({
          type: 'STYLE_WRITTEN',
          file: relPath, selector, property: cssProp, value
        }))
      }

      if (msg.type === 'GET_SOURCE_FILES') {
        const files = findCSSFiles(ROOT)
        socket.send(JSON.stringify({ type: 'SOURCE_FILES', files }))
      }

      if (msg.type === 'UPDATE_TEXT') {
        const { oldText, newText } = msg
        const result = updateTextInJSX(oldText, newText, ROOT)
        if (result) {
          console.log(`  ✦ text: "${oldText}" → "${newText}"`)
          console.log(`    → ${result}\n`)
          socket.send(JSON.stringify({ type: 'TEXT_WRITTEN', file: result, oldText, newText }))
        } else {
          socket.send(JSON.stringify({ type: 'TEXT_NOT_FOUND', oldText }))
        }
      }

    } catch (e) {
      console.error('  [inspector] error:', e.message)
    }
  })

  socket.on('close', () => console.log('  [inspector] browser disconnected'))
})

wss.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`  ✗ Port ${PORT} already in use. Kill the old process or use --port to change it.`)
    process.exit(1)
  }
})

function tryWrite(selector, property, value, root) {
  // Always write to inspector-overrides.css — never touch source files directly
  // This prevents overriding source CSS and keeps all inspector changes in one place
  return null
}

function updateRule(css, selector, property, value) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const propRegex = new RegExp(`(${escaped}\\s*\\{[^}]*?)${property}\\s*:[^;]+;`, 'g')
  if (propRegex.test(css)) return css.replace(propRegex, `$1${property}: ${value} !important;`)
  const blockRegex = new RegExp(`(${escaped}\\s*\\{)([^}]*)\\}`, 'g')
  if (blockRegex.test(css)) return css.replace(blockRegex, `$1$2  ${property}: ${value} !important;\n}`)
  return css
}

function appendRule(filePath, selector, property, value) {
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, '/* inspector-dev overrides — auto-generated, safe to edit */\n')
    autoImport(filePath)
  }

  let css = fs.readFileSync(filePath, 'utf-8')
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  // Try to update existing property within existing selector block
  const propRegex = new RegExp(`(${escaped}\\s*\\{[^}]*?)${property}\\s*:[^;]+;`, 'g')
  if (propRegex.test(css)) {
    css = css.replace(propRegex, `$1${property}: ${value} !important;`)
    fs.writeFileSync(filePath, css)
    return
  }

  // Try to add property to existing selector block
  const blockRegex = new RegExp(`(${escaped}\\s*\\{)([^}]*)(\\})`, 'g')
  if (blockRegex.test(css)) {
    css = css.replace(blockRegex, `$1$2  ${property}: ${value} !important;\n$3`)
    fs.writeFileSync(filePath, css)
    return
  }

  // Selector doesn't exist — append new block
  fs.appendFileSync(filePath, `\n${selector} {\n  ${property}: ${value} !important;\n}\n`)
}

function autoImport(overridesPath) {
  const dir = path.dirname(overridesPath)
  const basename = path.basename(overridesPath)
  
  // Look for a main CSS file in the same directory
  const candidates = ['globals.css', 'index.css', 'global.css', 'App.css', 'main.css']
  for (const candidate of candidates) {
    const mainCSS = path.join(dir, candidate)
    if (fs.existsSync(mainCSS)) {
      const content = fs.readFileSync(mainCSS, 'utf-8')
      if (!content.includes('inspector-overrides')) {
        fs.writeFileSync(mainCSS, `@import './${basename}';\n` + content)
        console.log(`  ✓ Auto-imported inspector-overrides.css into ${candidate}`)
      }
      return
    }
  }
}


function swapTailwindClass(selector, addClass, removeClasses, root) {
  const extensions = ['.jsx', '.tsx', '.js', '.ts', '.vue', '.svelte', '.html']
  const ignore = ['node_modules', '.next', '.git', 'dist', 'build']

  function walk(dir) {
    let results = []
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ignore.includes(entry.name)) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) results = results.concat(walk(full))
        else if (extensions.some(ext => entry.name.endsWith(ext))) results.push(full)
      }
    } catch {}
    return results
  }

  const files = walk(root)

  for (const file of files) {
    let content = fs.readFileSync(file, 'utf-8')
    let changed = false

    // Remove old classes and add new one
    for (const cls of removeClasses) {
      if (content.includes(cls)) {
        content = content.replace(
          new RegExp(`\\b${cls}\\b`, 'g'),
          addClass
        )
        changed = true
      }
    }

    // If no class was removed, just add the new class to any matching className
    if (!changed && content.includes(addClass)) {
      // Already has the class
      return file
    }

    if (changed) {
      fs.writeFileSync(file, content)
      return path.relative(root, file)
    }
  }
  return null
}

function findOrCreateOverrides(root) {
  // Find existing overrides file
  const candidates = [
    path.join(root, 'src', 'inspector-overrides.css'),
    path.join(root, 'styles', 'inspector-overrides.css'),
    path.join(root, 'app', 'inspector-overrides.css'),
  ]
  
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  
  // Create in src/ or styles/ or root
  const dirs = ['src', 'styles', 'app']
  for (const dir of dirs) {
    const dirPath = path.join(root, dir)
    if (fs.existsSync(dirPath)) {
      const filePath = path.join(dirPath, 'inspector-overrides.css')
      fs.writeFileSync(filePath, '/* inspector-dev overrides — auto-generated */\n')
      autoImport(filePath)
      return filePath
    }
  }
  
  // Fallback to root
  const filePath = path.join(root, 'inspector-overrides.css')
  fs.writeFileSync(filePath, '/* inspector-dev overrides — auto-generated */\n')
  return filePath
}


function updateTextInJSX(oldText, newText, root) {
  const extensions = ['.jsx', '.tsx', '.js', '.ts', '.vue', '.svelte']
  const ignore = ['node_modules', '.next', '.git', 'dist', 'build', '.vercel']

  function walk(dir) {
    let results = []
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ignore.includes(entry.name)) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) results = results.concat(walk(full))
        else if (extensions.some(ext => entry.name.endsWith(ext))) results.push(full)
      }
    } catch {}
    return results
  }

  const files = walk(root)
  
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf-8')
    // Look for the text in JSX context — between tags or in string literals
    if (content.includes(oldText)) {
      const updated = content.replaceAll(oldText, newText)
      if (updated !== content) {
        fs.writeFileSync(file, updated)
        return path.relative(root, file)
      }
    }
  }
  return null
}

function findCSSFiles(root) {
  const results = []
  const src = path.join(root, 'src')
  const app = path.join(root, 'app')
  const styles = path.join(root, 'styles')
  const dirs = [src, app, styles].filter(fs.existsSync)
  const searchIn = dirs.length ? dirs : [root]

  function walk(dir) {
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['node_modules', '.next', '.git', 'dist', 'build'].includes(entry.name)) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.(css|scss|sass)$/.test(entry.name)) results.push(full)
      }
    } catch {}
  }

  searchIn.forEach(walk)
  return results
}

console.log('  Waiting for browser connections...\n')
