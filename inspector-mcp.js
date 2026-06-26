#!/usr/bin/env node
/**
 * inspector-mcp.js
 *
 * MCP server for vite-plugin-inspector.
 * Gives Claude and Cursor direct access to your running dev site.
 *
 * ── Setup ────────────────────────────────────────────────────
 *
 * 1. Make sure your Vite dev server is running (npm run dev)
 *    with inspector-plugin.js in your vite.config.js
 *
 * 2. Add to Claude Desktop (~/.claude/claude_desktop_config.json):
 *    {
 *      "mcpServers": {
 *        "inspector": {
 *          "command": "node",
 *          "args": ["/absolute/path/to/inspector-mcp.js"]
 *        }
 *      }
 *    }
 *
 * 3. Add to Cursor (~/.cursor/mcp.json):
 *    {
 *      "mcpServers": {
 *        "inspector": {
 *          "command": "node",
 *          "args": ["/absolute/path/to/inspector-mcp.js"]
 *        }
 *      }
 *    }
 *
 * ── What Claude/Cursor can do ─────────────────────────────────
 *
 * "Make the hero title 60px and switch to Geist font"
 * "Change all buttons to have border-radius 10px"
 * "What color is the nav background?"
 * "Make the page background #fafafa"
 */

import { createInterface } from 'readline'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const WS_PORT = 9123

// ── stdio MCP protocol ────────────────────────────────────────

const rl = createInterface({ input: process.stdin, terminal: false })

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function success(id, text) {
  send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } })
}

function error(id, text) {
  send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } })
}

rl.on('line', async (line) => {
  let msg
  try { msg = JSON.parse(line.trim()) } catch { return }
  if (!msg || !msg.method) return

  // ── Handshake ──
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0', id: msg.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'vite-inspector', version: '0.1.0' }
      }
    })
    return
  }

  if (msg.method === 'notifications/initialized') return

  // ── Tool list ──
  if (msg.method === 'tools/list') {
    send({
      jsonrpc: '2.0', id: msg.id,
      result: {
        tools: [
          {
            name: 'apply_style',
            description: [
              'Apply a CSS style change to an element on the running dev site.',
              'Changes appear LIVE in the browser immediately AND write back to the source CSS file.',
              'Use this whenever the user asks to change how something looks on their site.',
              'Examples: change font size, color, spacing, border radius, font family, opacity, etc.',
            ].join(' '),
            inputSchema: {
              type: 'object',
              properties: {
                selector: {
                  type: 'string',
                  description: 'CSS selector for the element. Examples: "h1", ".hero-title", "#nav", "button.primary", "section.hero"'
                },
                property: {
                  type: 'string',
                  description: 'CSS property in camelCase or kebab-case. Examples: "fontSize", "color", "backgroundColor", "fontFamily", "borderRadius", "padding", "margin", "fontWeight", "letterSpacing", "lineHeight", "opacity", "gap"'
                },
                value: {
                  type: 'string',
                  description: 'New CSS value. Examples: "48px", "#3b82f6", "Inter, sans-serif", "10px", "bold", "1.5", "rgba(0,0,0,0.5)"'
                },
              },
              required: ['selector', 'property', 'value']
            }
          },

          {
            name: 'apply_styles_batch',
            description: [
              'Apply multiple CSS style changes at once.',
              'More efficient than calling apply_style repeatedly.',
              'Use this when the user asks for several changes at once,',
              'or when changing multiple properties on the same element.',
            ].join(' '),
            inputSchema: {
              type: 'object',
              properties: {
                changes: {
                  type: 'array',
                  description: 'List of style changes to apply',
                  items: {
                    type: 'object',
                    properties: {
                      selector: { type: 'string' },
                      property: { type: 'string' },
                      value: { type: 'string' },
                    },
                    required: ['selector', 'property', 'value']
                  }
                }
              },
              required: ['changes']
            }
          },

          {
            name: 'get_css_files',
            description: 'List all CSS and style files in the project. Use this to understand what files exist before suggesting where to make changes.',
            inputSchema: { type: 'object', properties: {} }
          }
        ]
      }
    })
    return
  }

  // ── Tool calls ──
  if (msg.method === 'tools/call') {
    const { name, arguments: args } = msg.params

    try {
      if (name === 'apply_style') {
        const result = await callInspector('APPLY_STYLE', {
          selector: args.selector,
          property: args.property,
          value: args.value,
        })
        success(msg.id, result)

      } else if (name === 'apply_styles_batch') {
        const lines = []
        for (const change of args.changes) {
          const result = await callInspector('APPLY_STYLE', change)
          lines.push(result)
        }
        success(msg.id, lines.join('\n'))

      } else if (name === 'get_css_files') {
        const result = await callInspector('GET_SOURCE_FILES', {})
        success(msg.id, result)

      } else {
        error(msg.id, `Unknown tool: ${name}`)
      }
    } catch (e) {
      error(msg.id, `Error: ${e.message}`)
    }
    return
  }

  // Unknown method — ignore silently
})

// ── WebSocket bridge to Vite plugin ──────────────────────────

function callInspector(type, payload) {
  return new Promise((resolve) => {
    let ws
    const timeout = setTimeout(() => {
      try { ws?.close() } catch {}
      resolve(
        '⚠️  Inspector not running.\n' +
        'Make sure your Vite dev server is running with inspector-plugin.js loaded.\n' +
        'Run: cd your-project && npm run dev'
      )
    }, 4000)

    try {
      // Dynamically require ws so this file works when ws is installed locally
      const WebSocket = require('ws')
      ws = new WebSocket(`ws://localhost:${WS_PORT}`)

      ws.on('open', () => {
        ws.send(JSON.stringify({ type, ...payload }))
      })

      ws.on('message', (raw) => {
        clearTimeout(timeout)
        ws.close()
        try {
          const msg = JSON.parse(raw.toString())
          if (msg.type === 'STYLE_WRITTEN') {
            const note = msg.note ? `\n   note: ${msg.note}` : ''
            resolve(`✦ applied: ${msg.selector} { ${msg.property}: ${msg.value} }\n   → ${msg.file}${note}`)
          } else if (msg.type === 'SOURCE_FILES') {
            if (!msg.files?.length) {
              resolve('No CSS files found in this project.')
            } else {
              resolve('CSS files in project:\n' + msg.files.map(f => '  • ' + f).join('\n'))
            }
          } else if (msg.type === 'WRITE_ERROR') {
            resolve(`Error writing to file: ${msg.error}`)
          } else {
            resolve(JSON.stringify(msg, null, 2))
          }
        } catch (e) {
          resolve(`Error parsing response: ${e.message}`)
        }
      })

      ws.on('error', (e) => {
        clearTimeout(timeout)
        resolve(
          '⚠️  Could not connect to inspector on port ' + WS_PORT + '.\n' +
          'Make sure your Vite dev server is running.\n' +
          `Error: ${e.message}`
        )
      })

    } catch (e) {
      clearTimeout(timeout)
      if (e.code === 'MODULE_NOT_FOUND') {
        resolve(
          '⚠️  ws package not found.\n' +
          'Run: npm install ws\n' +
          'in your project directory, then try again.'
        )
      } else {
        resolve(`Error: ${e.message}`)
      }
    }
  })
}

process.stderr.write('[inspector-mcp] started, waiting for connections...\n')
