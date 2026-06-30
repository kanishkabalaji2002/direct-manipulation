/**
 * inspector-next.js
 * 
 * Drop this file in your Next.js project root.
 * Then add ONE line to your layout.tsx or _app.tsx.
 * 
 * Usage in app/layout.tsx:
 *   import { InspectorScript } from '../inspector-next.js'
 *   // add <InspectorScript /> inside your <body>
 * 
 * Usage in pages/_app.tsx:
 *   import { InspectorScript } from '../inspector-next.js'  
 *   // add <InspectorScript /> inside your Component render
 *
 * Also run the file-writer server in a separate terminal:
 *   node inspector-server.js
 */

'use client'

// Only renders in development
export function InspectorScript() {
  if (process.env.NODE_ENV !== 'development') return null

  return (
    <>
      <script
        dangerouslySetInnerHTML={{
          __html: bootstrapScript()
        }}
      />
      <style dangerouslySetInnerHTML={{ __html: `
        #__insp_panel__ { display: none; }
      `}} />
    </>
  )
}

function bootstrapScript() {
  return `
(function() {
  if (typeof window === 'undefined') return;
  if (window.__inspector__) return; // already loaded

  let ws = null;

  function connectWS() {
    try {
      ws = new WebSocket('ws://localhost:9123');
      ws.onopen = function() { console.log('[inspector] file-writer connected'); };
      ws.onerror = function() { console.warn('[inspector] file-writer not running — preview only'); };
      ws.onclose = function() { setTimeout(connectWS, 3000); };
    } catch(e) {}
  }

  window.__inspector__ = {
    applyStyle: function(selector, property, value) {
      var styleEl = document.getElementById('__insp_styles__');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = '__insp_styles__';
        document.head.appendChild(styleEl);
      }
      var prop = property.replace(/([A-Z])/g, '-$1').toLowerCase();
      var sheet = styleEl.sheet;
      var rules = Array.from(sheet.cssRules || []);
      var idx = rules.findIndex(function(r) { return r.selectorText === selector; });
      if (idx >= 0) {
        sheet.cssRules[idx].style.setProperty(prop, value);
      } else {
        sheet.insertRule(selector + ' { ' + prop + ': ' + value + '; }', sheet.cssRules.length);
      }
      // Debounced — live preview instant, file write waits 600ms
      var writeKey = selector + ':' + property;
      window.__insp_debounce__ = window.__insp_debounce__ || {};
      clearTimeout(window.__insp_debounce__[writeKey]);
      var currentClasses = window.__insp_currentEl__ && window.__insp_currentEl__.className || '';
      window.__insp_debounce__[writeKey] = setTimeout(function() {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'APPLY_STYLE', selector: selector, property: property, value: value, currentClasses: currentClasses }));
        }
      }, 600);
    },

    getStyles: function(el) {
      var s = getComputedStyle(el);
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
      };
    },

    getSelector: function(el) {
      if (el.id) return '#' + el.id;
      var classes = Array.from(el.classList)
        .filter(function(c) { return !c.startsWith('__insp'); })
        .slice(0, 2).join('.');
      return classes ? el.tagName.toLowerCase() + '.' + classes : el.tagName.toLowerCase();
    }
  };

  function loadOverlay() {
    fetch('/__inspector_overlay__')
      .then(function(r) { return r.text(); })
      .catch(function() { return null; })
      .then(function(code) {
        if (code) {
          // If Next.js middleware serves the overlay, eval it
          // Otherwise fall back to inline mount
          try { eval(code); } catch(e) {}
        }
        mountInspector();
        connectWS();
        window.__inspector__.show && window.__inspector__.show();
      });
  }

  function mountInspector() {
    if (document.getElementById('__insp_panel__')) return;
    injectCSS();
    createPanel();
    createHighlight();
    bindEvents();
  }

  // ── Inline overlay (same as Vite version but self-contained) ──

  var panel, highlight, selected, boundSel;

  var FONTS = ['Inter','Geist','DM Sans','Plus Jakarta Sans','Outfit','Manrope',
    'Space Grotesk','Satoshi','Sora','Poppins','Raleway','Work Sans',
    'Playfair Display','Fraunces','Lora','Merriweather',
    'Space Mono','JetBrains Mono','Fira Code','system-ui','Georgia'];

  function show() {
    panel.style.display = 'flex';
    document.body.style.cursor = 'crosshair';
    var root = document.querySelector('#__next, main, [data-reactroot]');
    if (root) root.style.marginRight = '240px';
  }

  function hide() {
    panel.style.display = 'none';
    document.body.style.cursor = '';
    if (highlight) highlight.style.display = 'none';
    selected = null;
    var root = document.querySelector('#__next, main, [data-reactroot]');
    if (root) root.style.marginRight = '';
  }

  window.__inspector__.show = show;
  window.__inspector__.hide = hide;

  function bindEvents() {
    document.addEventListener('mousemove', function(e) {
      if (!panel || panel.style.display === 'none') return;
      var el = e.target;
      if (el.closest && el.closest('#__insp_panel__')) return;
      if (el.id === '__insp_hl__') return;
      var r = el.getBoundingClientRect();
      Object.assign(highlight.style, {
        display: 'block',
        top: (r.top + window.scrollY) + 'px',
        left: (r.left + window.scrollX) + 'px',
        width: r.width + 'px',
        height: r.height + 'px'
      });
    }, true);

    document.addEventListener('click', function(e) {
      if (!panel || panel.style.display === 'none') return;
      var el = e.target;
      if (el.closest && el.closest('#__insp_panel__')) return;
      if (el.id === '__insp_hl__') return;
      e.preventDefault();
      e.stopPropagation();
      selectElement(el);
    }, true);

    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') hide();
    }, true);
  }

  function selectElement(el) {
    selected = el;
    window.__insp_currentEl__ = el;
    var styles = window.__inspector__.getStyles(el);
    var sel = window.__inspector__.getSelector(el);

    q('#insp-tag').textContent = el.tagName.toLowerCase() +
      (el.id ? '#' + el.id : '') +
      (el.className && typeof el.className === 'string'
        ? '.' + el.className.split(' ').filter(function(c) { return !c.startsWith('__insp'); }).slice(0,2).join('.')
        : '');

    q('#insp-selector').textContent = sel;
    q('#insp-file').textContent = 'will write → src/inspector-overrides.css';
    q('#insp-empty').style.display = 'none';
    q('#insp-body').style.display = 'block';
    populate(styles);
    bindFields(sel);

    var hasText = el.childNodes && Array.from(el.childNodes).some(function(n) {
      return n.nodeType === 3 && n.textContent.trim();
    });
    var contentSection = q('#insp-content-section');
    if (hasText || /^(H[1-6]|P|SPAN|A|BUTTON|LABEL|LI)$/i.test(el.tagName)) {
      contentSection.style.display = 'block';
      q('#insp-content').value = el.textContent || '';
      q('#btn-apply-content').onclick = function() {
        var newText = q('#insp-content').value;
        if (el.children.length === 0) {
          el.textContent = newText;
        } else {
          var textNode = Array.from(el.childNodes).find(function(n) { return n.nodeType === 3; });
          if (textNode) textNode.textContent = newText;
        }
        toast('Text updated live');
      };
    } else {
      contentSection.style.display = 'none';
    }
  }

  function populate(s) {
    setv('f-size', parseFloat(s.fontSize) || 16);
    setv('f-weight', s.fontWeight || '400');
    setv('f-lh', +((parseFloat(s.lineHeight) / parseFloat(s.fontSize)) || 1.5).toFixed(2));
    setv('f-ls', parseFloat(s.letterSpacing) || 0);
    var col = rgb2hex(s.color), bg = rgb2hex(s.backgroundColor);
    setv('c-text', col); setv('c-text-hex', col);
    setv('c-bg', bg === '#00000000' ? '#ffffff' : bg); setv('c-bg-hex', bg);
    var op = parseFloat(s.opacity) || 1;
    setv('c-op', op); q('#insp-op-val').textContent = Math.round(op * 100) + '%';
    setv('s-pt', parseFloat(s.paddingTop) || 0);
    setv('s-pr', parseFloat(s.paddingRight) || 0);
    setv('s-pb', parseFloat(s.paddingBottom) || 0);
    setv('s-pl', parseFloat(s.paddingLeft) || 0);
    setv('s-mt', parseFloat(s.marginTop) || 0);
    setv('s-mr', parseFloat(s.marginRight) || 0);
    setv('s-mb', parseFloat(s.marginBottom) || 0);
    setv('s-ml', parseFloat(s.marginLeft) || 0);
    var rad = parseFloat(s.borderRadius) || 0;
    setv('s-rad', rad); q('#insp-rad-val').textContent = rad + 'px';
    setv('s-gap', parseFloat(s.gap) || 0);
    var fn = s.fontFamily && s.fontFamily.split(',')[0].replace(/['"]/g, '').trim();
    var sel2 = q('#f-family');
    var match = Array.from(sel2.options).find(function(o) {
      return o.value.toLowerCase() === (fn || '').toLowerCase();
    });
    if (match) sel2.value = match.value;
    else { sel2.add(new Option(fn, fn)); sel2.value = fn; }
  }

  function bindFields(sel) {
    if (boundSel === sel) return;
    boundSel = sel;

    function on(id, ev, fn) {
      var el = q('#' + id); if (!el) return;
      var c = el.cloneNode(true); el.parentNode.replaceChild(c, el);
      q('#' + id).addEventListener(ev, fn);
    }

    on('f-family','change',function() { window.__inspector__.applyStyle(sel,'fontFamily',"'" + getv('f-family') + "'"); });
    on('f-size','input',function() { window.__inspector__.applyStyle(sel,'fontSize',getv('f-size')+'px'); });
    on('f-weight','change',function() { window.__inspector__.applyStyle(sel,'fontWeight',getv('f-weight')); });
    on('f-lh','input',function() { window.__inspector__.applyStyle(sel,'lineHeight',getv('f-lh')); });
    on('f-ls','input',function() { window.__inspector__.applyStyle(sel,'letterSpacing',getv('f-ls')+'px'); });
    on('c-text','input',function(e) { setv('c-text-hex',e.target.value); window.__inspector__.applyStyle(sel,'color',e.target.value); });
    on('c-text-hex','change',function(e) { setv('c-text',e.target.value); window.__inspector__.applyStyle(sel,'color',e.target.value); });
    on('c-bg','input',function(e) { setv('c-bg-hex',e.target.value); window.__inspector__.applyStyle(sel,'backgroundColor',e.target.value); });
    on('c-op','input',function(e) { q('#insp-op-val').textContent=Math.round(e.target.value*100)+'%'; window.__inspector__.applyStyle(sel,'opacity',e.target.value); });
    on('s-rad','input',function(e) { q('#insp-rad-val').textContent=e.target.value+'px'; window.__inspector__.applyStyle(sel,'borderRadius',e.target.value+'px'); });
    [['s-pt','paddingTop'],['s-pr','paddingRight'],['s-pb','paddingBottom'],['s-pl','paddingLeft'],
     ['s-mt','marginTop'],['s-mr','marginRight'],['s-mb','marginBottom'],['s-ml','marginLeft']
    ].forEach(function(pair) {
      on(pair[0],'input',function() { window.__inspector__.applyStyle(sel,pair[1],getv(pair[0])+'px'); });
    });
    on('s-gap','input',function() { window.__inspector__.applyStyle(sel,'gap',getv('s-gap')+'px'); });
    on('btn-copy-prompt','click',function() {
      if (!selected) return;
      var s2 = window.__inspector__.getStyles(selected);
      var tag = selected.tagName.toLowerCase();
      var txt = (selected.textContent || '').trim().slice(0,60);
      var prompt = 'I am inspecting the element "' + sel + '" on my Next.js dev site (' + tag + (txt ? ': "' + txt + '"' : '') + ').\\n\\nCurrent styles:\\n- font: ' + s2.fontFamily + ', ' + s2.fontSize + ', weight ' + s2.fontWeight + '\\n- color: ' + s2.color + '\\n- background: ' + s2.backgroundColor + '\\n- padding: ' + s2.paddingTop + ' ' + s2.paddingRight + ' ' + s2.paddingBottom + ' ' + s2.paddingLeft + '\\n\\nPlease suggest improvements or apply the following change: ';
      navigator.clipboard.writeText(prompt);
      toast('Prompt copied!');
    });
    on('btn-copy-css','click',function() {
      if (!selected) return;
      var s2 = window.__inspector__.getStyles(selected);
      navigator.clipboard.writeText(sel + ' {\\n  font-size: ' + s2.fontSize + ';\\n  color: ' + s2.color + ';\\n}');
      toast('CSS copied!');
    });
  }

  function createPanel() {
    var d = document.createElement('div');
    d.id = '__insp_panel__';
    d.innerHTML = '<div class="ih"><div class="ih-l"><span class="il">✦</span><span class="it">Inspector</span></div><div class="ih-r"><span id="insp-tag" class="itag">—</span><button id="insp-col" class="ix">‹</button><button id="insp-x" class="ix">✕</button></div></div><div id="insp-empty" class="ie"><div class="ie-icon">⊹</div><div class="ie-txt">Click any element<br>to inspect it</div><div class="ie-key">esc to dismiss</div></div><div id="insp-body" style="display:none" class="ib"><div class="is"><div class="isl">Typography</div><div class="ir"><label class="ila">Font</label><select class="isel" id="f-family">' + FONTS.map(function(f) { return '<option>' + f + '</option>'; }).join('') + '</select></div><div class="ir"><label class="ila">Size</label><div class="iig"><input class="iin iin-sm" id="f-size" type="number" min="8" max="200"/><span class="iu">px</span></div></div><div class="ir"><label class="ila">Weight</label><select class="isel" id="f-weight">' + [100,200,300,400,500,600,700,800,900].map(function(w) { return '<option value="' + w + '">' + w + '</option>'; }).join('') + '</select></div><div class="ir"><label class="ila">Line H</label><div class="iig"><input class="iin iin-sm" id="f-lh" type="number" min="0.5" max="5" step="0.05"/><span class="iu">×</span></div></div><div class="ir"><label class="ila">Track</label><div class="iig"><input class="iin iin-sm" id="f-ls" type="number" min="-5" max="20" step="0.5"/><span class="iu">px</span></div></div></div><div class="is"><div class="isl">Color</div><div class="ir"><label class="ila">Text</label><div class="icr"><input class="isw" id="c-text" type="color"/><input class="iin ihex" id="c-text-hex" type="text" maxlength="7" placeholder="#000000"/></div></div><div class="ir"><label class="ila">Fill</label><div class="icr"><input class="isw" id="c-bg" type="color"/><input class="iin ihex" id="c-bg-hex" type="text" maxlength="7" placeholder="#ffffff"/></div></div><div class="ir"><label class="ila">Opacity</label><div class="iig"><input class="irng" id="c-op" type="range" min="0" max="1" step="0.01"/><span class="iu" id="insp-op-val">100%</span></div></div></div><div class="is"><div class="isl">Spacing</div><div class="isg"><span class="isgla">Padding</span><div class="isgi"><input class="iin iin-xs" id="s-pt" type="number" placeholder="T"/><input class="iin iin-xs" id="s-pr" type="number" placeholder="R"/><input class="iin iin-xs" id="s-pb" type="number" placeholder="B"/><input class="iin iin-xs" id="s-pl" type="number" placeholder="L"/></div><span class="isgla">Margin</span><div class="isgi"><input class="iin iin-xs" id="s-mt" type="number" placeholder="T"/><input class="iin iin-xs" id="s-mr" type="number" placeholder="R"/><input class="iin iin-xs" id="s-mb" type="number" placeholder="B"/><input class="iin iin-xs" id="s-ml" type="number" placeholder="L"/></div></div><div class="ir"><label class="ila">Radius</label><div class="iig"><input class="irng" id="s-rad" type="range" min="0" max="100"/><span class="iu" id="insp-rad-val">0px</span></div></div><div class="ir"><label class="ila">Gap</label><div class="iig"><input class="iin iin-sm" id="s-gap" type="number" min="0" max="200"/><span class="iu">px</span></div></div></div><div class="is isrc"><div class="isl">Source</div><div class="isf" id="insp-file">—</div><div class="issel" id="insp-selector">—</div></div><div class="is" id="insp-content-section" style="display:none"><div class="isl">Content</div><textarea class="icta" id="insp-content" rows="3" placeholder="Element text content..."></textarea><button class="ibtn ibtn-g" id="btn-apply-content" style="margin-top:6px;width:100%">Apply text ↵</button></div><div class="iact"><button class="ibtn ibtn-g" id="btn-copy-css">Copy CSS</button><button class="ibtn ibtn-p" id="btn-copy-prompt">Ask Claude ✦</button></div></div><div class="itst" id="insp-toast"></div>';
    document.body.appendChild(d);

    q('#insp-x').onclick = hide;

    var collapsed = false;
    q('#insp-col').onclick = function() {
      collapsed = !collapsed;
      var body = q('#insp-body'), empty = q('#insp-empty'), p = q('#__insp_panel__');
      var root = document.querySelector('#__next, main');
      if (collapsed) {
        body.style.display = 'none'; empty.style.display = 'none';
        p.style.width = '44px'; if (root) root.style.marginRight = '44px';
        q('#insp-col').textContent = '›';
        q('.it') && (q('.it').style.display = 'none');
        q('.itag') && (q('.itag').style.display = 'none');
      } else {
        p.style.width = '240px'; if (root) root.style.marginRight = '240px';
        q('#insp-col').textContent = '‹';
        q('.it') && (q('.it').style.display = '');
        q('.itag') && (q('.itag').style.display = '');
        if (selected) body.style.display = 'block'; else empty.style.display = 'flex';
      }
    };
    panel = d;
  }

  function createHighlight() {
    var d = document.createElement('div'); d.id = '__insp_hl__';
    document.body.appendChild(d); highlight = d;
  }

  function toast(msg) {
    var t = q('#insp-toast'); t.textContent = msg; t.classList.add('v');
    setTimeout(function() { t.classList.remove('v'); }, 2500);
  }

  function rgb2hex(rgb) {
    if (!rgb || rgb === 'transparent') return '#ffffff';
    if (rgb.startsWith('#')) return rgb;
    var m = rgb.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
    if (!m) return '#000000';
    return '#' + [m[1],m[2],m[3]].map(function(n) {
      return parseInt(n) < 16 ? '0' + parseInt(n).toString(16) : parseInt(n).toString(16);
    }).join('');
  }

  function q(s) { return document.querySelector(s); }
  function setv(id, v) { var e = q('#' + id); if (e) e.value = v; }
  function getv(id) { var e = q('#' + id); return e ? e.value : ''; }

  function injectCSS() {
    var s = document.createElement('style');
    s.textContent = '#__next, main { transition: margin-right 0.2s; } #__insp_panel__ { position:fixed;top:0;right:0;width:240px;height:100vh;background:#2c2c2c;color:#e6e6e6;font-family:-apple-system,BlinkMacSystemFont,\"Inter\",\"Segoe UI\",sans-serif;font-size:11px;display:none;flex-direction:column;z-index:999999;box-shadow:-1px 0 0 rgba(0,0,0,.4);border-left:1px solid #1e1e1e;overflow:hidden;-webkit-font-smoothing:antialiased; } .ih{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid #1e1e1e;flex-shrink:0;background:#262626} .ih-l,.ih-r{display:flex;align-items:center;gap:6px} .il{color:#0d99ff;font-size:13px}.it{font-weight:600;font-size:11px;color:#e6e6e6} .itag{font-size:10px;font-family:\"SF Mono\",Menlo,monospace;color:#9747ff;background:rgba(151,71,255,.14);padding:2px 6px;border-radius:3px;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .ix{background:none;border:none;color:#8c8c8c;cursor:pointer;font-size:13px;padding:2px 4px;line-height:1;border-radius:3px}.ix:hover{color:#fff;background:rgba(255,255,255,.08)} .ie{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#6e6e6e} .ie-icon{font-size:24px;color:#454545}.ie-txt{text-align:center;line-height:1.5;color:#8c8c8c;font-size:11px} .ie-key{font-size:10px;color:#5c5c5c;font-family:\"SF Mono\",Menlo,monospace} .ib{flex:1;overflow-y:auto;padding-bottom:12px} .ib::-webkit-scrollbar{width:4px}.ib::-webkit-scrollbar-thumb{background:#454545;border-radius:2px} .is{padding:10px 12px;border-bottom:1px solid #232323} .isl{font-size:10px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#8c8c8c;margin-bottom:8px} .ir{display:flex;align-items:center;gap:6px;margin-bottom:6px} .ila{font-size:10px;color:#8c8c8c;width:42px;flex-shrink:0} .isel,.iin{background:#383838;border:1px solid transparent;border-radius:3px;color:#e6e6e6;font-size:11px;padding:5px 6px;outline:none;transition:border-color .1s,background .1s} .isel:hover,.iin:hover{background:#3f3f3f} .isel:focus,.iin:focus{border-color:#0d99ff;background:#383838}.isel{flex:1;cursor:pointer}.iin{flex:1} .iin-sm{width:56px;flex:none}.iin-xs{width:34px;flex:none;text-align:center;padding:5px 2px} .ihex{width:68px;flex:none;font-family:\"SF Mono\",Menlo,monospace;letter-spacing:.01em} .iig{display:flex;align-items:center;gap:6px;flex:1}.iu{font-size:10px;color:#6e6e6e;min-width:14px} .icr{display:flex;align-items:center;gap:6px;flex:1} .isw{width:24px;height:24px;border-radius:4px;border:1px solid rgba(255,255,255,.12);padding:0;cursor:pointer;background:none;flex-shrink:0;box-shadow:0 0 0 1px rgba(0,0,0,.2) inset} .irng{flex:1;-webkit-appearance:none;height:2px;background:#454545;border-radius:1px;outline:none} .irng::-webkit-slider-thumb{-webkit-appearance:none;width:11px;height:11px;border-radius:50%;background:#fff;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.4)} .isg{display:grid;gap:5px;margin-bottom:7px} .isgla{font-size:10px;color:#6e6e6e;margin-bottom:3px;display:block} .isgi{display:flex;gap:4px} .isf{font-family:\"SF Mono\",Menlo,monospace;font-size:10px;color:#0d99ff;margin-bottom:4px;word-break:break-all} .issel{font-family:\"SF Mono\",Menlo,monospace;font-size:10px;color:#6e6e6e} .iact{display:flex;gap:6px;padding:10px 12px 0;flex-shrink:0} .ibtn{flex:1;padding:6px 10px;border-radius:4px;font-size:11px;font-weight:500;cursor:pointer;border:none;transition:all .12s} .ibtn-g{background:#383838;color:#c4c4c4;border:1px solid transparent}.ibtn-g:hover{background:#3f3f3f;color:#fff} .ibtn-p{background:#0d99ff;color:#fff}.ibtn-p:hover{background:#1ba1ff} .itst{position:absolute;bottom:14px;left:50%;transform:translateX(-50%) translateY(8px);background:#1a1a1a;border:1px solid #383838;color:#fff;padding:6px 12px;border-radius:6px;font-size:11px;white-space:nowrap;opacity:0;transition:all .2s;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,.4)} .itst.v{opacity:1;transform:translateX(-50%) translateY(0)} #__insp_hl__{position:absolute;pointer-events:none;z-index:999998;outline:1px solid #0d99ff;background:rgba(13,153,255,.08);border-radius:1px;display:none;transition:all .06s} .icta{width:100%;background:#383838;border:1px solid transparent;border-radius:3px;color:#e6e6e6;font-size:11px;padding:6px 7px;outline:none;resize:vertical;font-family:inherit;line-height:1.5;transition:border-color .1s} .icta:focus{border-color:#0d99ff}';
    document.head.appendChild(s);
  }

  // Auto-mount when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() { mountInspector(); connectWS(); show(); });
  } else {
    mountInspector(); connectWS(); show();
  }

  console.log('%c✦ Inspector active — click any element to inspect', 'color: #7c6ff7; font-weight: bold');
})();
  `;
}
