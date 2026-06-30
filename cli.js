#!/usr/bin/env node
/**
 * inspector-dev CLI
 * 
 * Usage:
 *   npx inspector-dev          — auto-detects framework, starts everything
 *   npx inspector-dev --port 9124   — custom port
 *   npx inspector-dev setup    — writes MCP config for Claude + Cursor
 *   npx inspector-dev mcp      — start MCP server only
 */

import fs from 'fs'
import path from 'path'
import { execSync, spawn } from 'child_process'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

const args = process.argv.slice(2)
const command = args[0]
const getArg = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : null
}

const PORT = parseInt(getArg('--port') || '9123')
const ROOT = getArg('--root') || process.cwd()

// ── Commands ──────────────────────────────────────────────────

if (command === 'setup') {
  runSetup()
} else if (command === 'mcp') {
  runMCP()
} else {
  runMain()
}

// ── Main: detect framework and start ─────────────────────────

async function runMain() {
  const framework = detectFramework(ROOT)

  console.log(`\n  ✦ inspector-dev`)
  console.log(`  Framework: ${framework}`)
  console.log(`  Root: ${ROOT}`)
  console.log(`  Port: ${PORT}`)
  console.log()

  if (framework === 'unknown') {
    console.log('  ⚠️  Could not detect framework.')
    console.log('  Make sure you run this from your project root.')
    console.log()
    process.exit(1)
  }

  if (framework === 'nextjs') {
    await setupNextJS(ROOT)
  } else if (framework === 'vite') {
    await setupVite(ROOT)
  }

  // Start the file-writer server
  const { startServer } = await import('../src/server.js')
  startServer({ port: PORT, root: ROOT })
}

// ── Framework detection ───────────────────────────────────────

function detectFramework(root) {
  const pkg = readJSON(path.join(root, 'package.json'))
  if (!pkg) return 'unknown'

  const deps = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
  }

  if (deps['next']) return 'nextjs'
  if (deps['vite'] || deps['@vitejs/plugin-react']) return 'vite'
  if (deps['@remix-run/dev']) return 'remix'
  if (deps['astro']) return 'astro'

  // Check for config files
  if (fs.existsSync(path.join(root, 'vite.config.js')) ||
      fs.existsSync(path.join(root, 'vite.config.ts'))) return 'vite'
  if (fs.existsSync(path.join(root, 'next.config.js')) ||
      fs.existsSync(path.join(root, 'next.config.ts'))) return 'nextjs'

  return 'unknown'
}

// ── Next.js setup ─────────────────────────────────────────────

async function setupNextJS(root) {
  // Set up CSS overrides file
  setupCSSOverrides(root, [
    'styles/globals.css',
    'app/globals.css', 
    'src/styles/globals.css',
    'styles/index.css',
    'src/index.css',
  ])

  // Check if already set up
  const appLayout = findFile(root, ['app/layout.tsx', 'app/layout.jsx'])
  const pagesApp = findFile(root, ['pages/_app.tsx', 'pages/_app.jsx', 'pages/_app.js'])

  if (appLayout) {
    const content = fs.readFileSync(appLayout, 'utf-8')
    if (content.includes('InspectorScript')) {
      console.log('  ✓ Inspector already added to layout')
      return
    }

    console.log('  Adding InspectorScript to app/layout...')
    const updated = addToAppLayout(content)
    fs.writeFileSync(appLayout, updated)
    console.log(`  ✓ Updated ${path.relative(root, appLayout)}`)

  } else if (pagesApp) {
    const content = fs.readFileSync(pagesApp, 'utf-8')
    if (content.includes('InspectorScript')) {
      console.log('  ✓ Inspector already added to _app')
      return
    }

    console.log('  Adding InspectorScript to pages/_app...')
    const updated = addToPagesApp(content)
    fs.writeFileSync(pagesApp, updated)
    console.log(`  ✓ Updated ${path.relative(root, pagesApp)}`)

  } else {
    console.log('  ⚠️  Could not find app/layout or pages/_app')
    console.log('  Add this manually to your root layout:')
    console.log()
    console.log(`  import { InspectorScript } from 'inspector-dev/next'`)
    console.log(`  // add <InspectorScript /> inside your root element`)
    console.log()
  }

  // Copy the next component if not already importable
  const nextComponentSrc = path.join(__dirname, '../src/next-component.js')
  console.log(`\n  ✦ Start your dev server: npm run dev`)
  console.log(`  ✦ Open localhost:3000 (or your port) — inspector loads automatically\n`)
}

// ── Vite setup ────────────────────────────────────────────────

async function setupVite(root) {
  // Set up CSS overrides file
  setupCSSOverrides(root, [
    'src/index.css',
    'src/styles/index.css',
    'src/App.css',
    'src/styles/global.css',
  ])

  const configFile = findFile(root, ['vite.config.js', 'vite.config.ts'])

  if (!configFile) {
    console.log('  ⚠️  Could not find vite.config.js')
    return
  }

  const content = fs.readFileSync(configFile, 'utf-8')
  if (content.includes('inspector-dev')) {
    console.log('  ✓ Inspector already in vite.config')
    return
  }

  console.log('  Adding inspector plugin to vite.config...')
  const updated = addToViteConfig(content)
  fs.writeFileSync(configFile, updated)
  console.log(`  ✓ Updated ${path.relative(root, configFile)}`)
  console.log(`\n  ✦ Start your dev server: npm run dev`)
  console.log(`  ✦ Inspector loads automatically\n`)
}


// ── CSS overrides setup ───────────────────────────────────────

function setupCSSOverrides(root, candidates) {
  // Find the main CSS file
  const mainCSS = findFile(root, candidates)

  // Create inspector-overrides.css next to the main CSS file
  let overridesPath
  if (mainCSS) {
    overridesPath = path.join(path.dirname(mainCSS), 'inspector-overrides.css')
  } else {
    // Fallback: create in src/ or root
    const srcDir = path.join(root, 'src')
    const dir = fs.existsSync(srcDir) ? srcDir : root
    overridesPath = path.join(dir, 'inspector-overrides.css')
  }

  // Create the overrides file if it doesn't exist
  if (!fs.existsSync(overridesPath)) {
    fs.writeFileSync(overridesPath, '/* inspector-dev overrides — auto-generated, safe to edit */\n')
    console.log(`  ✓ Created ${path.relative(root, overridesPath)}`)
  }

  // Add @import to the main CSS file if not already there
  if (mainCSS) {
    const content = fs.readFileSync(mainCSS, 'utf-8')
    const importLine = `@import './${path.basename(overridesPath)}';`
    if (!content.includes('inspector-overrides')) {
      fs.writeFileSync(mainCSS, importLine + '\n' + content)
      console.log(`  ✓ Added @import to ${path.relative(root, mainCSS)}`)
    }
  }
}

// ── File patching helpers ─────────────────────────────────────

function addToAppLayout(content) {
  // Add import after last import line
  const importLine = `import { InspectorScript } from 'inspector-dev/next'`
  const lastImportIdx = content.lastIndexOf('\nimport ')
  const afterImports = content.indexOf('\n', lastImportIdx + 1)
  content = content.slice(0, afterImports) + '\n' + importLine + content.slice(afterImports)

  // Add component before {children}
  content = content.replace('{children}', '<InspectorScript />\n      {children}')
  return content
}

function addToPagesApp(content) {
  const importLine = `import { InspectorScript } from 'inspector-dev/next'`
  const lastImportIdx = content.lastIndexOf('\nimport ')
  const afterImports = content.indexOf('\n', lastImportIdx + 1)
  content = content.slice(0, afterImports) + '\n' + importLine + content.slice(afterImports)

  // Add after first JSX opening tag in return
  content = content.replace(/return \(\s*\n(\s*)<(\w+)/, (match, indent, tag) => {
    return `return (\n${indent}<${tag}`
  })

  // Find the Component render and add before it
  content = content.replace('<Component ', '<>\n        <InspectorScript />\n        <Component ')
  content = content.replace(/(<\/\w+>\s*\n\s*\);\s*\})/m, (match) => {
    return match.replace('>', '>\n      </>').replace('</', '</>')
  })

  return content
}

function addToViteConfig(content) {
  // Add import
  content = `import inspector from 'inspector-dev/vite'\n` + content
  // Add to plugins array
  content = content.replace('plugins: [', 'plugins: [\n    inspector(),')
  return content
}

// ── Setup command: write MCP configs ─────────────────────────

function runSetup() {
  const mcpServerPath = path.resolve(__dirname, '../src/mcp-server.js')

  const mcpConfig = {
    mcpServers: {
      inspector: {
        command: 'node',
        args: [mcpServerPath]
      }
    }
  }

  console.log('\n  ✦ inspector-dev setup\n')

  // Claude Desktop
  const claudeConfig = path.join(
    process.env.HOME,
    'Library/Application Support/Claude/claude_desktop_config.json'
  )
  writeOrMergeMCP(claudeConfig, mcpConfig, 'Claude Desktop')

  // Cursor
  const cursorConfig = path.join(process.env.HOME, '.cursor/mcp.json')
  writeOrMergeMCP(cursorConfig, mcpConfig, 'Cursor')

  console.log('\n  Restart Claude Desktop and/or Cursor to apply.\n')
}

function writeOrMergeMCP(configPath, mcpConfig, name) {
  try {
    let existing = {}
    if (fs.existsSync(configPath)) {
      existing = JSON.parse(fs.readFileSync(configPath, 'utf-8'))
    }
    existing.mcpServers = existing.mcpServers || {}
    existing.mcpServers.inspector = mcpConfig.mcpServers.inspector
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    fs.writeFileSync(configPath, JSON.stringify(existing, null, 2))
    console.log(`  ✓ ${name} config updated`)
    console.log(`    ${configPath}`)
  } catch (e) {
    console.log(`  ⚠️  Could not write ${name} config: ${e.message}`)
  }
}

// ── MCP server command ────────────────────────────────────────

async function runMCP() {
  const { startMCP } = await import('../src/mcp-server.js')
  startMCP({ port: PORT })
}

// ── Utils ─────────────────────────────────────────────────────

function readJSON(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf-8')) } catch { return null }
}

function findFile(root, candidates) {
  for (const c of candidates) {
    const full = path.join(root, c)
    if (fs.existsSync(full)) return full
  }
  return null
}
