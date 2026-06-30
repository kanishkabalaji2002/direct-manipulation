// inspector-plugin.js
// Drop this in your project root and add it to vite.config.js
// Press alt+d in the browser to toggle the inspector

import { WebSocketServer } from 'ws'
import fs from 'fs'
import path from 'path'

export default function inspectorPlugin() {
  let wss = null
  let viteRoot = process.cwd()

  return {
    name: 'vite-inspector',
    apply: 'serve',

    configureServer(server) {
      viteRoot = server.config.root

      // Start WebSocket server for file writeback
      wss = new WebSocketServer({ port: 9123 })

      wss.on('connection', (socket) => {
        console.log('\n  ✦ [inspector] browser connected\n')

        socket.on('message', (raw) => {
          try {
            const msg = JSON.parse(raw.toString())

            if (msg.type === 'APPLY_STYLE') {
              const { selector, property, value } = msg
              const cssProp = property.replace(/([A-Z])/g, '-$1').toLowerCase()
              const fallback = path.join(viteRoot, 'src', 'inspector-overrides.css')
              appendRule(fallback, selector, cssProp, value)
              console.log(`  ✦ [inspector] ${selector} { ${cssProp}: ${value} }`)
              console.log(`               → src/inspector-overrides.css\n`)
              socket.send(JSON.stringify({ type: 'STYLE_WRITTEN', file: 'src/inspector-overrides.css', selector, property: cssProp, value }))
            }

            if (msg.type === 'UPDATE_TEXT') {
              const { oldText, newText } = msg
              const result = updateTextInJSX(oldText, newText, viteRoot)
              if (result) {
                console.log(`  ✦ [inspector] text: "${oldText}" → "${newText}"`)
                console.log(`               → ${result}\n`)
                socket.send(JSON.stringify({ type: 'TEXT_WRITTEN', file: result, oldText, newText }))
              } else {
                console.log(`  ✦ [inspector] text not found: "${oldText}"\n`)
                socket.send(JSON.stringify({ type: 'TEXT_NOT_FOUND', oldText }))
              }
            }
          } catch (e) {
            console.error('[inspector] error:', e.message)
          }
        })
      })

      wss.on('error', (e) => {
        if (e.code === 'EADDRINUSE') {
          console.warn('[inspector] port 9123 in use — file writeback disabled')
        }
      })

      console.log('\n  ✦ Inspector ready — press alt+d in browser to toggle\n')
    },

    // Serve the overlay UI as a virtual module
    resolveId(id) {
      if (id === '/__inspector__/overlay.js') return id
    },

    load(id) {
      if (id === '/__inspector__/overlay.js') return overlayCode()
    },

    // Inject bootstrap script into HTML
    transformIndexHtml() {
      return [{
        tag: 'script',
        attrs: { type: 'module' },
        children: bootstrapScript(),
        injectTo: 'body',
      }]
    }
  }
}

// ─── File writeback ───────────────────────────────────────────


function updateTextInJSX(oldText, newText, root) {
  const extensions = ['.jsx', '.tsx', '.js', '.ts', '.vue', '.svelte']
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

  for (const file of walk(root)) {
    const content = fs.readFileSync(file, 'utf-8')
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

function tryWriteToSourceFile(selector, property, value, root) {
  // Always use inspector-overrides.css — never touch source files directly
  return null
}

function updateRule(css, selector, property, value) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  // Try updating existing property in block
  const propRegex = new RegExp(`(${escaped}\\s*\\{[^}]*?)${property}\\s*:[^;]+;`, 'g')
  if (propRegex.test(css)) {
    return css.replace(propRegex, `$1${property}: ${value};`)
  }

  // Try adding property to existing block
  const blockRegex = new RegExp(`(${escaped}\\s*\\{)([^}]*)\\}`, 'g')
  if (blockRegex.test(css)) {
    return css.replace(blockRegex, `$1$2  ${property}: ${value};\n}`)
  }

  return css // not found
}

function appendRule(filePath, selector, property, value) {
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, '/* inspector-dev overrides */\n')
  }

  let css = fs.readFileSync(filePath, 'utf-8')
  const escaped = selector.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')

  // Update existing property in existing block
  const propRegex = new RegExp(`(${escaped}\\s*\\{[^}]*?)${property}\\s*:[^;]+;`, 'g')
  if (propRegex.test(css)) {
    fs.writeFileSync(filePath, css.replace(propRegex, `$1${property}: ${value} !important;`))
    return
  }

  // Add property to existing block
  const blockRegex = new RegExp(`(${escaped}\\s*\\{)([^}]*)(\\})`, 'g')
  if (blockRegex.test(css)) {
    fs.writeFileSync(filePath, css.replace(blockRegex, `$1$2  ${property}: ${value} !important;\n$3`))
    return
  }

  // Append new block
  fs.appendFileSync(filePath, `\n${selector} {\n  ${property}: ${value} !important;\n}\n`)
}

function findCSSFiles(root) {
  const results = []
  const src = path.join(root, 'src')
  const dir = fs.existsSync(src) ? src : root

  function walk(d) {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(css|scss|sass)$/.test(entry.name)) results.push(full)
    }
  }
  walk(dir)
  return results
}

// ─── Bootstrap script (injected into HTML) ────────────────────

function bootstrapScript() {
  return `
    let ws = null

    function connectWS() {
      ws = new WebSocket('ws://localhost:9123')
      ws.onopen = () => console.log('[inspector] file-writer connected')
      ws.onerror = () => console.warn('[inspector] file-writer not running — preview only')
      ws.onclose = () => setTimeout(connectWS, 3000)
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data)
          if (msg.type === 'TEXT_WRITTEN') {
            window.__inspector__._toast && window.__inspector__._toast('Saved to ' + msg.file)
          } else if (msg.type === 'TEXT_NOT_FOUND') {
            window.__inspector__._toast && window.__inspector__._toast('Could not find text in source files')
          }
        } catch {}
      }
    }

    window.__inspector__ = {
      sendMessage(msg) {
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(msg))
          return true
        }
        return false
      },

      applyStyle(selector, property, value) {
        // Live preview
        let sheet = document.getElementById('__insp_styles__')
        if (!sheet) {
          const s = document.createElement('style')
          s.id = '__insp_styles__'
          document.head.appendChild(s)
          sheet = s
        }
        const prop = property.replace(/([A-Z])/g, '-$1').toLowerCase()
        const rules = Array.from(sheet.sheet.cssRules || [])
        const idx = rules.findIndex(r => r.selectorText === selector)
        if (idx >= 0) {
          sheet.sheet.cssRules[idx].style.setProperty(prop, value, 'important')
        } else {
          sheet.sheet.insertRule(\`\${selector} { \${prop}: \${value} !important; }\`, sheet.sheet.cssRules.length)
        }

        // Write to file — debounced so sliders/color picker don't write every frame
        const writeKey = selector + ':' + property
        clearTimeout(window.__insp_debounce__ && window.__insp_debounce__[writeKey])
        window.__insp_debounce__ = window.__insp_debounce__ || {}
        // Send currentClasses so server can do Tailwind class swapping
        const currentClasses = window.__insp_currentEl__?.className || ''
        window.__insp_debounce__[writeKey] = setTimeout(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'APPLY_STYLE', selector, property, value, currentClasses }))
          }
        }, 600)
      },

      getStyles(el) {
        const s = getComputedStyle(el)
        return {
          fontFamily: s.fontFamily, fontSize: s.fontSize,
          fontWeight: s.fontWeight, lineHeight: s.lineHeight,
          letterSpacing: s.letterSpacing, color: s.color,
          backgroundColor: s.backgroundColor,
          paddingTop: s.paddingTop, paddingRight: s.paddingRight,
          paddingBottom: s.paddingBottom, paddingLeft: s.paddingLeft,
          marginTop: s.marginTop, marginRight: s.marginRight,
          marginBottom: s.marginBottom, marginLeft: s.marginLeft,
          borderRadius: s.borderRadius, gap: s.gap,
          width: s.width, height: s.height, opacity: s.opacity,
        }
      },

      getSelector(el) {
        if (el.id) return '#' + el.id
        const classes = Array.from(el.classList)
          .filter(c => !c.startsWith('__insp'))
          .slice(0, 2).join('.')
        return classes ? el.tagName.toLowerCase() + '.' + classes : el.tagName.toLowerCase()
      }
    }

    // Auto-load immediately — no hotkey needed
    async function load() {
      const { mount } = await import('/__inspector__/overlay.js')
      mount()
      connectWS()
      window.__inspector__.show()
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', load)
    } else {
      load()
    }

    console.log('%c✦ Inspector active — click any element to inspect', 'color: #7c6ff7; font-weight: bold')
  `
}

// ─── Overlay UI ───────────────────────────────────────────────

function overlayCode() {
  return `
// Only system-safe fonts that render without needing an external font load.
// Web fonts (Inter, Geist, etc.) require @font-face/<link> in the project — 
// since we can't guarantee that's present, we stick to fonts every OS ships with.
const FONTS = [
  'system-ui', 'Arial', 'Helvetica', 'Georgia', 'Times New Roman', 'Garamond',
  'Courier New', 'Verdana', 'Trebuchet MS', 'Tahoma', 'Palatino', 'Impact',
]

let panel, highlight, selected, boundSel

export function mount() {
  injectCSS()
  panel = mkPanel()
  highlight = mkHighlight()
  document.addEventListener('mousemove', onMove, true)
  document.addEventListener('click', onClick, true)
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide() }, true)
  window.__inspector__.show = show
  window.__inspector__.hide = hide
}

export function show() {
  panel.style.display = 'flex'
  document.body.style.cursor = 'crosshair'
  const root = document.querySelector('#root, #app, [data-reactroot]')
  if (root) root.style.marginRight = '220px'
}

export function hide() {
  panel.style.display = 'none'
  document.body.style.cursor = ''
  highlight.style.display = 'none'
  selected = null
  const root = document.querySelector('#root, #app, [data-reactroot]')
  if (root) root.style.marginRight = ''
}

function onMove(e) {
  if (panel.style.display === 'none') return
  const el = e.target
  if (el.closest('#__insp_panel__') || el.id === '__insp_hl__') return
  const r = el.getBoundingClientRect()
  Object.assign(highlight.style, {
    display: 'block',
    top: r.top + scrollY + 'px', left: r.left + scrollX + 'px',
    width: r.width + 'px', height: r.height + 'px'
  })
}

function onClick(e) {
  if (panel.style.display === 'none') return
  const el = e.target
  if (el.closest('#__insp_panel__') || el.id === '__insp_hl__') return
  e.preventDefault(); e.stopPropagation()
  selected = el
  window.__insp_currentEl__ = el
  const styles = window.__inspector__.getStyles(el)
  const sel = window.__inspector__.getSelector(el)

  // Tag
  q('#insp-tag').textContent = el.tagName.toLowerCase() +
    (el.id ? '#'+el.id : '') +
    (el.className && typeof el.className === 'string'
      ? '.'+el.className.split(' ').filter(c=>!c.startsWith('__insp')).slice(0,2).join('.')
      : '')

  q('#insp-selector').textContent = sel
  q('#insp-file').textContent = 'will write → src/inspector-overrides.css'
  q('#insp-empty').style.display = 'none'
  q('#insp-body').style.display = 'block'
  populate(styles)
  bindFields(sel)

  // Show content editor if element has direct text
  const hasText = el.childNodes && Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())
  const contentSection = q('#insp-content-section')
  if (hasText || el.tagName.match(/^(H[1-6]|P|SPAN|A|BUTTON|LABEL|LI|TD|TH|CAPTION|FIGCAPTION)$/i)) {
    contentSection.style.display = 'block'
    q('#insp-content').value = el.textContent || ''
    // Apply content button
    const btn = q('#btn-apply-content')
    const newBtn = btn.cloneNode(true)
    btn.parentNode.replaceChild(newBtn, btn)
    q('#btn-apply-content').onclick = () => {
      const oldText = el.textContent?.trim()
      const newText = q('#insp-content').value
      // Update DOM directly for live preview
      if (el.children.length === 0) {
        el.textContent = newText
      } else {
        const textNode = Array.from(el.childNodes).find(n => n.nodeType === 3)
        if (textNode) textNode.textContent = newText
        else el.prepend(document.createTextNode(newText))
      }
      // Send to server to update JSX source file
      const sent = window.__inspector__.sendMessage({ type: 'UPDATE_TEXT', oldText, newText })
      toast(sent ? 'Saving to source file...' : 'Live only — server not connected')
    }
    // Also wire textarea Enter key (shift+enter for newline)
    const ta = q('#insp-content')
    const newTa = ta.cloneNode(true)
    ta.parentNode.replaceChild(newTa, ta)
    q('#insp-content').value = el.textContent || ''
    q('#insp-content').addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        q('#btn-apply-content').click()
      }
    })
  } else {
    contentSection.style.display = 'none'
  }
}

function populate(s) {
  setv('f-size', parseFloat(s.fontSize)||16)
  setv('f-weight', s.fontWeight||'400')
  setv('f-lh', +(parseFloat(s.lineHeight)/parseFloat(s.fontSize)).toFixed(2)||1.5)
  setv('f-ls', parseFloat(s.letterSpacing)||0)
  const col = rgb2hex(s.color), bg = rgb2hex(s.backgroundColor)
  setv('c-text', col); setv('c-text-hex', col)
  setv('c-bg', bg === '#00000000' ? '#ffffff' : bg); setv('c-bg-hex', bg)
  const op = parseFloat(s.opacity)??1
  setv('c-op', op); q('#insp-op-val').textContent = Math.round(op*100)+'%'
  setv('s-pt', parseFloat(s.paddingTop)||0)
  setv('s-pr', parseFloat(s.paddingRight)||0)
  setv('s-pb', parseFloat(s.paddingBottom)||0)
  setv('s-pl', parseFloat(s.paddingLeft)||0)
  setv('s-mt', parseFloat(s.marginTop)||0)
  setv('s-mr', parseFloat(s.marginRight)||0)
  setv('s-mb', parseFloat(s.marginBottom)||0)
  setv('s-ml', parseFloat(s.marginLeft)||0)
  const rad = parseFloat(s.borderRadius)||0
  setv('s-rad', rad); q('#insp-rad-val').textContent = rad+'px'
  setv('s-gap', parseFloat(s.gap)||0)
  // font family
  const fn = s.fontFamily?.split(',')[0]?.replace(/['"]/g,'').trim()
  const sel2 = q('#f-family')
  const match = Array.from(sel2.options).find(o=>o.value.toLowerCase()===fn?.toLowerCase())
  if (match) sel2.value = match.value
  else { sel2.add(new Option(fn,fn)); sel2.value = fn }
}

function bindFields(sel) {
  if (boundSel === sel) return
  boundSel = sel
  const ap = (prop, fn) => rebind(prop.replace(/([A-Z])/g,'-$1').split('-')[0]+'_'+prop, () => {
    window.__inspector__.applyStyle(sel, prop, fn())
  })

  // Re-bind by cloning nodes to clear old listeners
  function on(id, ev, fn) {
    const el = q('#'+id); if(!el) return
    const c = el.cloneNode(true); el.parentNode.replaceChild(c,el)
    q('#'+id).addEventListener(ev, fn)
  }

  on('f-family','change',()=>{
    const fontVal = getv('f-family')
    const needsQuotes = fontVal.includes(' ') && fontVal !== 'system-ui'
    const cssValue = needsQuotes ? "'" + fontVal + "', sans-serif" : fontVal + (fontVal === 'system-ui' ? '' : ', sans-serif')
    window.__inspector__.applyStyle(sel,'fontFamily', cssValue)
  })
  on('f-size','input',()=>window.__inspector__.applyStyle(sel,'fontSize',getv('f-size')+'px'))
  on('f-weight','change',()=>window.__inspector__.applyStyle(sel,'fontWeight',getv('f-weight')))
  on('f-lh','input',()=>window.__inspector__.applyStyle(sel,'lineHeight',getv('f-lh')))
  on('f-ls','input',()=>window.__inspector__.applyStyle(sel,'letterSpacing',getv('f-ls')+'px'))
  on('c-text','input',e=>{setv('c-text-hex',e.target.value);window.__inspector__.applyStyle(sel,'color',e.target.value)})
  on('c-text-hex','change',e=>{setv('c-text',e.target.value);window.__inspector__.applyStyle(sel,'color',e.target.value)})
  on('c-bg','input',e=>{setv('c-bg-hex',e.target.value);window.__inspector__.applyStyle(sel,'backgroundColor',e.target.value)})
  on('c-op','input',e=>{q('#insp-op-val').textContent=Math.round(e.target.value*100)+'%';window.__inspector__.applyStyle(sel,'opacity',e.target.value)})
  on('s-rad','input',e=>{q('#insp-rad-val').textContent=e.target.value+'px';window.__inspector__.applyStyle(sel,'borderRadius',e.target.value+'px')})
  ;[['s-pt','paddingTop'],['s-pr','paddingRight'],['s-pb','paddingBottom'],['s-pl','paddingLeft'],
    ['s-mt','marginTop'],['s-mr','marginRight'],['s-mb','marginBottom'],['s-ml','marginLeft'],
  ].forEach(([id,prop])=>on(id,'input',()=>window.__inspector__.applyStyle(sel,prop,getv(id)+'px')))
  on('s-gap','input',()=>window.__inspector__.applyStyle(sel,'gap',getv('s-gap')+'px'))

  on('btn-copy-css','click',()=>{
    if(!selected) return
    const s2=window.__inspector__.getStyles(selected)
    navigator.clipboard.writeText(\`\${sel} { font-size: \${s2.fontSize}; color: \${s2.color}; }\`)
    toast('CSS copied!')
  })
  on('btn-copy-prompt','click',()=>{
    if(!selected) return
    const s2=window.__inspector__.getStyles(selected)
    navigator.clipboard.writeText(\`Update styles for "\${sel}": font-family \${s2.fontFamily}, font-size \${s2.fontSize}, color \${s2.color}, background \${s2.backgroundColor}, padding \${s2.paddingTop} \${s2.paddingRight} \${s2.paddingBottom} \${s2.paddingLeft}.\`)
    toast('AI prompt copied!')
  })
}

function mkPanel() {
  const d = document.createElement('div')
  d.id = '__insp_panel__'
  d.innerHTML = \`
    <div class="ih">
      <div class="ih-l"><span class="il">✦</span><span class="it">Inspector</span></div>
      <div class="ih-r"><span id="insp-tag" class="itag">—</span><button id="insp-col" class="ix" title="Collapse">‹</button><button id="insp-x" class="ix" title="Close">✕</button></div>
    </div>
    <div id="insp-empty" class="ie"><div class="ie-icon">⊹</div><div class="ie-txt">Click any element<br>to inspect it</div><div class="ie-key">esc to dismiss</div></div>
    <div id="insp-body" style="display:none" class="ib">
      <div class="is"><div class="isl">Typography</div>
        <div class="ir"><label class="ila">Font</label><select class="isel" id="f-family">\${FONTS.map(f=>\`<option>\${f}</option>\`).join('')}</select></div>
        <div class="ir"><label class="ila">Size</label><div class="iig"><input class="iin iin-sm" id="f-size" type="number" min="8" max="200"/><span class="iu">px</span></div></div>
        <div class="ir"><label class="ila">Weight</label><select class="isel" id="f-weight">\${[100,200,300,400,500,600,700,800,900].map(w=>\`<option value="\${w}">\${w}</option>\`).join('')}</select></div>
        <div class="ir"><label class="ila">Line H</label><div class="iig"><input class="iin iin-sm" id="f-lh" type="number" min="0.5" max="5" step="0.05"/><span class="iu">×</span></div></div>
        <div class="ir"><label class="ila">Track</label><div class="iig"><input class="iin iin-sm" id="f-ls" type="number" min="-5" max="20" step="0.5"/><span class="iu">px</span></div></div>
      </div>
      <div class="is"><div class="isl">Color</div>
        <div class="ir"><label class="ila">Text</label><div class="icr"><input class="isw" id="c-text" type="color"/><input class="iin ihex" id="c-text-hex" type="text" maxlength="7" placeholder="#000000"/></div></div>
        <div class="ir"><label class="ila">Fill</label><div class="icr"><input class="isw" id="c-bg" type="color"/><input class="iin ihex" id="c-bg-hex" type="text" maxlength="7" placeholder="#ffffff"/></div></div>
        <div class="ir"><label class="ila">Opacity</label><div class="iig"><input class="irng" id="c-op" type="range" min="0" max="1" step="0.01"/><span class="iu" id="insp-op-val">100%</span></div></div>
      </div>
      <div class="is"><div class="isl">Spacing</div>
        <div class="isg"><span class="isgla">Padding</span><div class="isgi"><input class="iin iin-xs" id="s-pt" type="number" placeholder="T"/><input class="iin iin-xs" id="s-pr" type="number" placeholder="R"/><input class="iin iin-xs" id="s-pb" type="number" placeholder="B"/><input class="iin iin-xs" id="s-pl" type="number" placeholder="L"/></div></span>
        <span class="isgla">Margin</span><div class="isgi"><input class="iin iin-xs" id="s-mt" type="number" placeholder="T"/><input class="iin iin-xs" id="s-mr" type="number" placeholder="R"/><input class="iin iin-xs" id="s-mb" type="number" placeholder="B"/><input class="iin iin-xs" id="s-ml" type="number" placeholder="L"/></div></div>
        <div class="ir"><label class="ila">Radius</label><div class="iig"><input class="irng" id="s-rad" type="range" min="0" max="100"/><span class="iu" id="insp-rad-val">0px</span></div></div>
        <div class="ir"><label class="ila">Gap</label><div class="iig"><input class="iin iin-sm" id="s-gap" type="number" min="0" max="200"/><span class="iu">px</span></div></div>
      </div>
      <div class="is isrc"><div class="isl">Source</div><div class="isf" id="insp-file">—</div><div class="issel" id="insp-selector">—</div></div>
      <div class="is" id="insp-content-section" style="display:none">
        <div class="isl">Content</div>
        <textarea class="icta" id="insp-content" rows="3" placeholder="Element text content..."></textarea>
        <button class="ibtn ibtn-g" id="btn-apply-content" style="margin-top:6px;width:100%">Apply text ↵</button>
      </div>
      <div class="iact">
        <button class="ibtn ibtn-g" id="btn-copy-css">Copy CSS</button>
        <button class="ibtn ibtn-p" id="btn-copy-prompt">Ask AI ✦</button>
      </div>
    </div>
    <div class="itst" id="insp-toast"></div>
  \`
  document.body.appendChild(d)
  q('#insp-x').onclick = hide

  // Collapse toggle
  let collapsed = false
  q('#insp-col').onclick = () => {
    collapsed = !collapsed
    const body = q('#insp-body')
    const empty = q('#insp-empty')
    const p = q('#__insp_panel__')
    if (collapsed) {
      body.style.display = 'none'
      empty.style.display = 'none'
      p.style.width = '44px'
      q('#insp-col').textContent = '›'
      q('.it') && (q('.it').style.display = 'none')
      q('.itag') && (q('.itag').style.display = 'none')
    } else {
      p.style.width = '220px'
      q('#insp-col').textContent = '‹'
      q('.it') && (q('.it').style.display = '')
      q('.itag') && (q('.itag').style.display = '')
      if (selected) body.style.display = 'block'
      else empty.style.display = 'flex'
    }
  }

  return d
}

function mkHighlight() {
  const d = document.createElement('div')
  d.id = '__insp_hl__'
  document.body.appendChild(d)
  return d
}

function toast(msg) {
  const t = q('#insp-toast')
  t.textContent = msg; t.classList.add('v')
  setTimeout(()=>t.classList.remove('v'), 2500)
}

function rgb2hex(rgb) {
  if (!rgb || rgb === 'transparent') return '#ffffff'
  if (rgb.startsWith('#')) return rgb
  const m = rgb.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/)
  if (!m) return '#000000'
  return '#'+[m[1],m[2],m[3]].map(n=>+n<16?'0'+parseInt(n).toString(16):parseInt(n).toString(16)).join('')
}

function q(s) { return document.querySelector(s) }
function setv(id, v) { const e=q('#'+id); if(e) e.value=v }
function getv(id) { return q('#'+id)?.value??'' }

function injectCSS() {
  const s = document.createElement('style')
  s.textContent = \`
    #__insp_panel__ {
      position:fixed;top:0;right:0;width:220px;height:100vh;
      background:#1a1a1f;color:#e8e8ec;
      font-family:-apple-system,BlinkMacSystemFont,'Inter',sans-serif;font-size:12px;
      display:none;flex-direction:column;z-index:999999;
      box-shadow:-4px 0 24px rgba(0,0,0,.4);border-left:1px solid rgba(255,255,255,.06);overflow:hidden;
    }
    .ih{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.07);flex-shrink:0}
    .ih-l,.ih-r{display:flex;align-items:center;gap:8px}
    .il{color:#7c6ff7;font-size:14px}.it{font-weight:600;font-size:13px;letter-spacing:-.01em}
    .itag{font-size:10px;font-family:monospace;color:#7c6ff7;background:rgba(124,111,247,.12);padding:2px 6px;border-radius:4px;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ix{background:none;border:none;color:#555;cursor:pointer;font-size:12px;padding:2px 4px}.ix:hover{color:#fff}
    .ie{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#555}
    .ie-icon{font-size:28px;color:#333}.ie-txt{text-align:center;line-height:1.6;color:#555}
    .ie-key{font-size:10px;color:#3a3a3a;font-family:monospace}
    .ib{flex:1;overflow-y:auto;padding-bottom:16px}
    .ib::-webkit-scrollbar{width:3px}.ib::-webkit-scrollbar-thumb{background:#333;border-radius:2px}
    .is{padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.05)}
    .isl{font-size:10px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#4a4a5a;margin-bottom:10px}
    .ir{display:flex;align-items:center;gap:8px;margin-bottom:7px}
    .ila{font-size:11px;color:#666;width:46px;flex-shrink:0}
    .isel,.iin{background:#111116;border:1px solid rgba(255,255,255,.07);border-radius:5px;color:#e8e8ec;font-size:12px;padding:4px 7px;outline:none}
    .isel:focus,.iin:focus{border-color:#7c6ff7}.isel{flex:1;cursor:pointer}.iin{flex:1}
    .iin-sm{width:60px;flex:none}.iin-xs{width:38px;flex:none;text-align:center;padding:4px 3px}
    .ihex{width:72px;flex:none;font-family:monospace}
    .iig{display:flex;align-items:center;gap:4px;flex:1}.iu{font-size:10px;color:#555;min-width:14px}
    .icr{display:flex;align-items:center;gap:6px;flex:1}
    .isw{width:26px;height:26px;border-radius:5px;border:1px solid rgba(255,255,255,.1);padding:0;cursor:pointer;background:none;flex-shrink:0}
    .irng{flex:1;-webkit-appearance:none;height:3px;background:#2a2a35;border-radius:2px;outline:none}
    .irng::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;border-radius:50%;background:#7c6ff7;cursor:pointer}
    .isg{display:grid;gap:6px;margin-bottom:8px}
    .isgla{font-size:10px;color:#555;margin-bottom:2px;display:block}
    .isgi{display:flex;gap:4px}
    .isrc{}.isf{font-family:monospace;font-size:10px;color:#7c6ff7;margin-bottom:4px}
    .issel{font-family:monospace;font-size:10px;color:#555}
    .iact{display:flex;gap:8px;padding:12px 14px 0;flex-shrink:0}
    .ibtn{flex:1;padding:7px 10px;border-radius:6px;font-size:11px;font-weight:500;cursor:pointer;border:none;transition:all .15s}
    .ibtn-g{background:rgba(255,255,255,.05);color:#888;border:1px solid rgba(255,255,255,.07)}.ibtn-g:hover{background:rgba(255,255,255,.09);color:#ccc}
    .ibtn-p{background:#7c6ff7;color:#fff}.ibtn-p:hover{background:#8f84f8}
    .itst{position:absolute;bottom:16px;left:50%;transform:translateX(-50%) translateY(8px);background:rgba(124,111,247,.9);color:#fff;padding:6px 12px;border-radius:20px;font-size:11px;white-space:nowrap;opacity:0;transition:all .2s;pointer-events:none}
    .itst.v{opacity:1;transform:translateX(-50%) translateY(0)}
    #__insp_hl__{position:absolute;pointer-events:none;z-index:999998;outline:2px solid #7c6ff7;background:rgba(124,111,247,.06);border-radius:2px;display:none;transition:all .08s}
    .icta{width:100%;background:#111116;border:1px solid rgba(255,255,255,.07);border-radius:5px;color:#e8e8ec;font-size:12px;padding:6px 8px;outline:none;resize:vertical;font-family:inherit;line-height:1.5}
    .icta:focus{border-color:#7c6ff7}
  \`
  document.head.appendChild(s)
}
`
}
