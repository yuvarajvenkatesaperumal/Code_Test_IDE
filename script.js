/* ══════════════════════════════════════════════════
   BROWSER IDE – MAIN SCRIPT
   ══════════════════════════════════════════════════ */

'use strict';

/* ══════════════════════════════════════════════════
   STATE
   ══════════════════════════════════════════════════ */
const STATE = {
  files:          {},
  activeFile:     null,
  openTabs:       [],
  modifiedFiles:  new Set(),
  previewVisible: false,
  panelsVisible:  true,
  pyodide:        null,
  pyodideLoading: false,
  autoSaveTimer:  null,
};

/* ══════════════════════════════════════════════════
   DOM REFS  – filled in init() after DOMContentLoaded
   ══════════════════════════════════════════════════ */
const $ = id => document.getElementById(id);
let DOM = {};

/* ══════════════════════════════════════════════════
   ACE EDITOR
   ══════════════════════════════════════════════════ */
let aceEditor;

function initAce() {
  ace.require('ace/ext/language_tools');
  aceEditor = ace.edit('ace-editor');
  aceEditor.setTheme('ace/theme/one_dark');
  aceEditor.setOptions({
    enableBasicAutocompletion: true,
    enableLiveAutocompletion: true,
    enableSnippets: true,
    // --- ADD THESE FOR A VS CODE FEEL ---
    behavioursEnabled: true,        // Auto-close brackets/quotes
    cursorStyle: "smooth",          // Smooth blinking cursor
    useWorker: true,                // Enables syntax checking (red underlines for errors)
    // ------------------------------------
    showPrintMargin: false,
    showGutter: true,
    displayIndentGuides: true,
    useSoftTabs: true,
    tabSize: 2,
    fontSize: '14px',               // Slightly larger for readability
    fontFamily: "'JetBrains Mono', monospace",
});
  // Add this inside initAce()
aceEditor.session.on('change', () => {
    // Only auto-update if it's a Web file (HTML/CSS/JS)
    const ext = STATE.activeFile ? STATE.activeFile.split('.').pop().toLowerCase() : '';
    if (['html', 'css', 'js'].includes(ext)) {
        // Debounce: Wait 500ms after last keystroke to refresh preview
        clearTimeout(window.liveUpdateTimer);
        window.liveUpdateTimer = setTimeout(() => {
            STATE.files[STATE.activeFile] = aceEditor.getValue();
            runPreview(); 
        }, 500); 
    }
});

  aceEditor.session.on('change', () => {
    if (STATE.activeFile) {
      const v = aceEditor.getValue();
      if (STATE.files[STATE.activeFile] !== v) {
        STATE.files[STATE.activeFile] = v;
        STATE.modifiedFiles.add(STATE.activeFile);
        updateTabModified(STATE.activeFile, true);
        scheduleAutoSave();
      }
    }
  });

  aceEditor.selection.on('changeCursor', () => {
    const { row, column } = aceEditor.selection.getCursor();
    if (DOM.statusCursor) DOM.statusCursor.textContent = `Ln ${row + 1}, Col ${column + 1}`;
  });
}

/* ── Language helpers ───────────────────────────── */
function getAceMode(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  return ({
    html: 'ace/mode/html',   css:  'ace/mode/css',
    js:   'ace/mode/javascript', py: 'ace/mode/python',
    json: 'ace/mode/json',   md:   'ace/mode/markdown',
    txt:  'ace/mode/text',   ts:   'ace/mode/typescript',
    xml:  'ace/mode/xml',    yaml: 'ace/mode/yaml',
    yml:  'ace/mode/yaml',   sh:   'ace/mode/sh',
    sql:  'ace/mode/sql',    cpp:  'ace/mode/c_cpp',
    c:    'ace/mode/c_cpp',  java: 'ace/mode/java',
    rs:   'ace/mode/rust',   go:   'ace/mode/golang',
    rb:   'ace/mode/ruby',   php:  'ace/mode/php',
  })[ext] || 'ace/mode/text';
}

function getLangLabel(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  return ({
    html: 'HTML', css: 'CSS', js: 'JavaScript', py: 'Python',
    json: 'JSON', md: 'Markdown', ts: 'TypeScript', xml: 'XML',
    yaml: 'YAML', yml: 'YAML', sh: 'Shell', sql: 'SQL',
    cpp: 'C++', c: 'C', java: 'Java', rs: 'Rust', go: 'Go',
    rb: 'Ruby', php: 'PHP', txt: 'Plain Text',
  })[ext] || ext.toUpperCase();
}

function getFileIcon(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  return ({
    html: '🌐', css: '🎨', js: '⚡', py: '🐍', json: '📋',
    md: '📝', ts: '💠', xml: '📄', yaml: '⚙️', yml: '⚙️',
    sh: '🖥️', sql: '🗄️', cpp: '⚙️', c: '⚙️', java: '☕',
    rs: '🦀', go: '🐹', rb: '💎', php: '🐘', txt: '📄',
  })[ext] || '📄';
}

/* ══════════════════════════════════════════════════
   FILE SYSTEM
   ══════════════════════════════════════════════════ */
function createFile(name, content = '') {
  if (STATE.files.hasOwnProperty(name)) {
    logConsole(`File "${name}" already exists.`, 'warn');
    return false;
  }
  STATE.files[name] = content;
  if (!STATE.openTabs.includes(name)) STATE.openTabs.push(name);
  renderFileTree();
  renderTabs();
  switchToFile(name);
  scheduleAutoSave();
  return true;
}

function renameFile(oldName, newName) {
  if (!newName || newName === oldName) return;
  if (STATE.files.hasOwnProperty(newName)) {
    logConsole(`File "${newName}" already exists.`, 'warn');
    return;
  }
  STATE.files[newName] = STATE.files[oldName];
  delete STATE.files[oldName];

  const tabIdx = STATE.openTabs.indexOf(oldName);
  if (tabIdx !== -1) STATE.openTabs[tabIdx] = newName;

  if (STATE.modifiedFiles.has(oldName)) {
    STATE.modifiedFiles.delete(oldName);
    STATE.modifiedFiles.add(newName);
  }
  if (STATE.activeFile === oldName) STATE.activeFile = newName;

  renderFileTree();
  renderTabs();
  if (STATE.activeFile === newName) updateStatusBar(newName);
  scheduleAutoSave();
}

function deleteFile(name) {
  if (!STATE.files.hasOwnProperty(name)) return;
  delete STATE.files[name];
  STATE.modifiedFiles.delete(name);

  const tabIdx = STATE.openTabs.indexOf(name);
  if (tabIdx !== -1) STATE.openTabs.splice(tabIdx, 1);

  if (STATE.activeFile === name) {
    STATE.activeFile = STATE.openTabs[0] || Object.keys(STATE.files)[0] || null;
  }

  renderFileTree();
  renderTabs();

  if (STATE.activeFile) {
    switchToFile(STATE.activeFile);
  } else {
    aceEditor.setValue('', -1);
    aceEditor.setReadOnly(true);
    updateStatusBar(null);
  }
  scheduleAutoSave();
}

function switchToFile(name) {
  if (!STATE.files.hasOwnProperty(name)) return;

  if (STATE.activeFile && STATE.activeFile !== name) {
    STATE.files[STATE.activeFile] = aceEditor.getValue();
  }

  STATE.activeFile = name;

  if (!STATE.openTabs.includes(name)) {
    STATE.openTabs.push(name);
    renderTabs();
  }

  aceEditor.setReadOnly(false);

  const session = ace.createEditSession(STATE.files[name], getAceMode(name));
  session.setUseSoftTabs(true);
  session.setTabSize(2);
  session.on('change', () => {
    if (STATE.activeFile) {
      const v = aceEditor.getValue();
      if (STATE.files[STATE.activeFile] !== v) {
        STATE.files[STATE.activeFile] = v;
        STATE.modifiedFiles.add(STATE.activeFile);
        updateTabModified(STATE.activeFile, true);
        scheduleAutoSave();
      }
    }
  });
  aceEditor.setSession(session);

  aceEditor.selection.on('changeCursor', () => {
    const { row, column } = aceEditor.selection.getCursor();
    if (DOM.statusCursor) DOM.statusCursor.textContent = `Ln ${row + 1}, Col ${column + 1}`;
  });

  updateStatusBar(name);
  highlightActiveTab(name);
  highlightActiveFile(name);
  aceEditor.focus();
}

/* ══════════════════════════════════════════════════
   RENDER: FILE TREE
   ══════════════════════════════════════════════════ */
function renderFileTree() {
  DOM.fileTree.innerHTML = '';
  const priority = ['index.html', 'style.css', 'script.js', 'main.py'];
  const names = Object.keys(STATE.files).sort((a, b) => {
    const ai = priority.indexOf(a), bi = priority.indexOf(b);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.localeCompare(b);
  });

  names.forEach(name => {
    const item = document.createElement('div');
    item.className = 'file-item' + (name === STATE.activeFile ? ' active' : '');
    item.dataset.file = name;
    item.innerHTML = `
      <span class="file-icon">${getFileIcon(name)}</span>
      <span class="file-name" title="${name}">${name}</span>
      <span class="file-actions">
        <button class="rename-btn" title="Rename">✏️</button>
        <button class="delete-btn" title="Delete">🗑️</button>
      </span>`;

    item.querySelector('.file-name').addEventListener('click', () => switchToFile(name));
    item.querySelector('.file-icon').addEventListener('click', () => switchToFile(name));
    item.querySelector('.rename-btn').addEventListener('click', e => {
      e.stopPropagation(); promptRenameFile(name);
    });
    item.querySelector('.delete-btn').addEventListener('click', e => {
      e.stopPropagation(); promptDeleteFile(name);
    });
    DOM.fileTree.appendChild(item);
  });
}

function highlightActiveFile(name) {
  DOM.fileTree.querySelectorAll('.file-item').forEach(el =>
    el.classList.toggle('active', el.dataset.file === name)
  );
}

/* ══════════════════════════════════════════════════
   RENDER: TABS
   ══════════════════════════════════════════════════ */
function renderTabs() {
  DOM.editorTabs.innerHTML = '';
  STATE.openTabs.forEach(name => {
    if (!STATE.files.hasOwnProperty(name)) return;
    const tab = document.createElement('div');
    tab.className = 'editor-tab'
      + (name === STATE.activeFile     ? ' active'   : '')
      + (STATE.modifiedFiles.has(name) ? ' modified' : '');
    tab.dataset.file = name;
    tab.innerHTML = `
      <span class="file-icon" style="font-size:11px">${getFileIcon(name)}</span>
      <span class="tab-name">${name}</span>
      <span class="tab-dot"></span>
      <button class="tab-close" title="Close tab">×</button>`;

    tab.querySelector('.tab-name').addEventListener('click', () => switchToFile(name));
    tab.querySelector('.file-icon').addEventListener('click', () => switchToFile(name));
    tab.querySelector('.tab-close').addEventListener('click', e => {
      e.stopPropagation(); closeTab(name);
    });
    DOM.editorTabs.appendChild(tab);
  });
}

function highlightActiveTab(name) {
  DOM.editorTabs.querySelectorAll('.editor-tab').forEach(el =>
    el.classList.toggle('active', el.dataset.file === name)
  );
}

// Use data-file attribute (not CSS.escape) — safe for any filename
function updateTabModified(name, isModified) {
  DOM.editorTabs.querySelectorAll('.editor-tab').forEach(el => {
    if (el.dataset.file === name) el.classList.toggle('modified', isModified);
  });
}

function closeTab(name) {
  const idx = STATE.openTabs.indexOf(name);
  if (idx !== -1) STATE.openTabs.splice(idx, 1);
  STATE.modifiedFiles.delete(name);

  if (STATE.activeFile === name) {
    const next = STATE.openTabs[Math.max(0, idx - 1)] || STATE.openTabs[0] || null;
    STATE.activeFile = next;
    if (next) switchToFile(next);
    else {
      aceEditor.setValue('', -1);
      aceEditor.setReadOnly(true);
      updateStatusBar(null);
    }
  }
  renderTabs();
}

/* ══════════════════════════════════════════════════
   STATUS BAR
   ══════════════════════════════════════════════════ */
function updateStatusBar(name) {
  if (!name) {
    DOM.statusFilename.textContent = 'No file open';
    DOM.statusLang.textContent     = '';
    return;
  }
  DOM.statusFilename.textContent = name;
  DOM.statusLang.textContent     = getLangLabel(name);
  if (STATE.previewVisible) DOM.previewUrlFile.textContent = name;
}

/* ══════════════════════════════════════════════════
   AUTO SAVE
   ══════════════════════════════════════════════════ */
function scheduleAutoSave() {
  clearTimeout(STATE.autoSaveTimer);
  DOM.statusAutosave.textContent = '◌ Saving…';
  DOM.statusAutosave.className   = 'status-saving';
  STATE.autoSaveTimer = setTimeout(() => {
    persistWorkspace();
    STATE.modifiedFiles.clear();
    DOM.editorTabs.querySelectorAll('.editor-tab').forEach(el => el.classList.remove('modified'));
    DOM.statusAutosave.textContent = '● Auto-saved';
    DOM.statusAutosave.className   = 'status-saved';
  }, 1200);
}

function persistWorkspace() {
  try {
    localStorage.setItem('browser-ide-workspace', JSON.stringify({
      files:      STATE.files,
      activeFile: STATE.activeFile,
      openTabs:   STATE.openTabs,
      assignment: DOM.assignmentText.value,
      testCases:  DOM.testCasesText.value,
    }));
  } catch (e) { console.warn('Auto-save failed:', e); }
}

function restoreWorkspace() {
  try {
    const raw = localStorage.getItem('browser-ide-workspace');
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (data.files && typeof data.files === 'object') {
      STATE.files      = data.files;
      STATE.openTabs   = Array.isArray(data.openTabs) ? data.openTabs : Object.keys(data.files);
      STATE.activeFile = data.activeFile || Object.keys(data.files)[0] || null;
      if (data.assignment) DOM.assignmentText.value = data.assignment;
      if (data.testCases)  DOM.testCasesText.value  = data.testCases;
      return true;
    }
  } catch (e) { console.warn('Restore failed:', e); }
  return false;
}

/* ══════════════════════════════════════════════════
   CONSOLE OUTPUT
   ══════════════════════════════════════════════════ */
function logConsole(message, type = 'stdout') {
  const prefixMap = {
    stdout: '▸', stderr: '✖', warn: '⚠',
    info:   'ℹ', system: '»', success: '✔',
  };
  const line   = document.createElement('div');
  line.className = `console-line ${type}`;
  const prefix = document.createElement('span');
  prefix.className   = 'console-prefix';
  prefix.textContent = prefixMap[type] || '▸';
  const text = document.createElement('span');
  text.className   = 'console-text';
  text.textContent = message;
  line.appendChild(prefix);
  line.appendChild(text);
  DOM.consoleOutput.appendChild(line);
  DOM.consoleOutput.scrollTop = DOM.consoleOutput.scrollHeight;
}

function logConsoleSep() {
  const sep = document.createElement('div');
  sep.className = 'console-sep';
  DOM.consoleOutput.appendChild(sep);
}

function logRunHeader(label) {
  const h = document.createElement('div');
  h.className = 'console-run-header';
  h.innerHTML = `<span class="run-dot"></span><span>Running: ${label}</span>`;
  DOM.consoleOutput.appendChild(h);
}

function clearConsole() { DOM.consoleOutput.innerHTML = ''; }

/* ══════════════════════════════════════════════════
   PREVIEW  (HTML + CSS + JS combined)
   ══════════════════════════════════════════════════ */
function buildPreviewHTML() {
  const htmlContent = STATE.files['index.html'] || '<html><body><p>No index.html found.</p></body></html>';
  const cssContent  = STATE.files['style.css']  || '';
  const jsContent   = STATE.files['script.js']  || '';

  const consoleProxy = `<script>
(function(){
  var s=function(t,a){window.parent.postMessage({type:'console',level:t,args:a.map(String)},'*');};
  ['log','warn','error','info'].forEach(function(m){
    var o=console[m].bind(console);
    console[m]=function(){o.apply(console,arguments);s(m,Array.from(arguments));};
  });
  window.onerror=function(msg,src,line){
    window.parent.postMessage({type:'console',level:'error',args:[msg+' ('+src+':'+line+')']}, '*');
  };
})();
<\/script>`;

  let doc = htmlContent;
  if (/<\/head>/i.test(doc)) {
    doc = doc.replace(/<\/head>/i,
      `<style>/* style.css */\n${cssContent}\n</style>\n${consoleProxy}\n</head>`);
  } else {
    doc = consoleProxy + `<style>${cssContent}</style>` + doc;
  }
  const safeJs = jsContent.replace(/<\/script>/gi, '<\\/script>');
  if (/<\/body>/i.test(doc)) {
    doc = doc.replace(/<\/body>/i, `<script>/* script.js */\n${safeJs}\n<\/script>\n</body>`);
  } else {
    doc += `<script>${safeJs}<\/script>`;
  }
  return doc;
}

function runPreview() {
  // Use index.html as the entry point, or the current file if it's HTML
  const activeExt = STATE.activeFile ? STATE.activeFile.split('.').pop().toLowerCase() : '';
  const entryPoint = (activeExt === 'html') ? STATE.activeFile : 'index.html';
  
  const htmlContent = STATE.files[entryPoint] || '<html><body><p>No HTML file found to preview.</p></body></html>';
  const cssContent  = STATE.files['style.css']  || '';
  const jsContent   = STATE.files['script.js']  || '';

  // This script proxies console logs from the iframe back to your IDE console
  const consoleProxy = `
<script>
(function(){
  var s = function(t, a){
    window.parent.postMessage({type:'console', level:t, args:a.map(String)}, '*');
  };
  ['log','warn','error','info'].forEach(function(m){
    var o = console[m].bind(console);
    console[m] = function(){ 
      o.apply(console, arguments); 
      s(m, Array.from(arguments)); 
    };
  });
  window.onerror = function(msg, src, line){
    window.parent.postMessage({type:'console', level:'error', args:[msg + ' (' + line + ')']}, '*');
  };
})();
<\/script>`;

  let doc = htmlContent;

  // Inject CSS and the Console Proxy into <head>
  if (/<head>/i.test(doc)) {
    doc = doc.replace(/<head>/i, `<head>${consoleProxy}<style>${cssContent}</style>`);
  } else {
    doc = consoleProxy + `<style>${cssContent}</style>` + doc;
  }

  // Inject JS before </body>
  const safeJs = jsContent.replace(/<\/script>/gi, '<\\/script>');
  if (/<\/body>/i.test(doc)) {
    doc = doc.replace(/<\/body>/i, `<script>${safeJs}<\/script></body>`);
  } else {
    doc += `<script>${safeJs}<\/script>`;
  }

  // Set the iframe content
  DOM.previewIframe.srcdoc = doc;
  
  if (STATE.previewVisible) {
    DOM.previewUrlFile.textContent = entryPoint;
  }
}

function togglePreview(forceShow) {
  const shouldShow     = forceShow !== undefined ? forceShow : !STATE.previewVisible;
  STATE.previewVisible = shouldShow;
  const panel          = DOM.previewPanel;
  if (shouldShow) {
    panel.classList.remove('hidden');
    setTimeout(() => panel.classList.add('visible'), 10);
    DOM.workspace.classList.add('preview-open');
    runPreview();
  } else {
    panel.classList.remove('visible');
    DOM.workspace.classList.remove('preview-open');
    setTimeout(() => { if (!STATE.previewVisible) panel.classList.add('hidden'); }, 260);
  }
}

window.addEventListener('message', e => {
  if (e.data && e.data.type === 'console') {
    const typeMap = { log: 'stdout', warn: 'warn', error: 'stderr', info: 'info' };
    logConsole(`[preview] ${e.data.args.join(' ')}`, typeMap[e.data.level] || 'stdout');
  }
});

/* ══════════════════════════════════════════════════
   PYTHON EXECUTION  (Pyodide – lazy loaded)

   Named initPyodide (not loadPyodide) to avoid
   shadowing the window.loadPyodide global that the
   Pyodide CDN script registers.
   ══════════════════════════════════════════════════ */
async function initPyodide() {
  if (STATE.pyodide) return STATE.pyodide;
  if (STATE.pyodideLoading) {
    return new Promise(resolve => {
      const t = setInterval(() => {
        if (STATE.pyodide) { clearInterval(t); resolve(STATE.pyodide); }
      }, 200);
    });
  }

  STATE.pyodideLoading = true;

  const overlay = document.createElement('div');
  overlay.id = 'py-loading';
  overlay.innerHTML = `<div class="py-spinner"></div><div class="py-loading-text">Initializing Python Runtime…</div>`;
  $('center-panel').appendChild(overlay);

  await new Promise((resolve, reject) => {
    const s    = document.createElement('script');
    s.src      = 'https://cdn.jsdelivr.net/pyodide/v0.25.1/full/pyodide.js';
    s.onload   = resolve;
    s.onerror  = reject;
    document.head.appendChild(s);
  });

  STATE.pyodide       = await window.loadPyodide({ indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.25.1/full/' });
  STATE.pyodideLoading = false;
  overlay.remove();
  return STATE.pyodide;
}

async function runPython(code) {
  logRunHeader('Python');
  let pyodide = await initPyodide();

  // 1. Check and load NumPy/Pandas if used in the code
  if (code.includes("import numpy") || code.includes("import pandas")) {
    logConsole("Loading scientific packages (this may take a few seconds)...", "system");
    await pyodide.loadPackage(["numpy", "pandas"]);
  }

  // 2. IMPORTANT: Create an output collector
  // This captures the 'print' statements from Python
  pyodide.setStdout({
    batched: (text) => {
      logConsole(text, 'stdout');
    }
  });

  // 3. Input Bridge Patch
  const inputPatch = `
import builtins
import js
def custom_input(prompt=""):
    return js.prompt(prompt)
builtins.input = custom_input
`;

  try {
    // 4. Run the code
    await pyodide.runPythonAsync(inputPatch + "\n" + code);
    logConsole('Python execution complete.', 'success');
  } catch (e) {
    logConsole(e.message, 'stderr');
  }
}

/* ══════════════════════════════════════════════════
   RUN DISPATCHER
   ══════════════════════════════════════════════════ */
function runCurrentFile() {
  if (!STATE.activeFile) { logConsole('No file open.', 'warn'); return; }
  
  // Save current editor content to state before running
  STATE.files[STATE.activeFile] = aceEditor.getValue();

  clearConsole();
  logConsoleSep();

  const ext = STATE.activeFile.split('.').pop().toLowerCase();

  if (ext === 'py') {
    runPython(STATE.files[STATE.activeFile]);
  } 
  else if (['html', 'css', 'js'].includes(ext)) {
    logRunHeader(`${STATE.activeFile} (Web Preview)`);
    
    // Always refresh the preview content
    runPreview(); 

    // If the preview panel is hidden, show it
    if (!STATE.previewVisible) {
      togglePreview(true);
    }

    logConsole('Preview updated.', 'success');
    logConsole('Logs from your code will appear here.', 'system');
  } 
  else {
    logConsole(`Cannot run file type: .${ext}`, 'warn');
  }
}

function runJavaScript(code) {
  const logs = [];
  const fakeConsole = {
    log:   (...a) => a.forEach(x => logs.push({ type: 'stdout', msg: fmtArg(x) })),
    warn:  (...a) => a.forEach(x => logs.push({ type: 'warn',   msg: fmtArg(x) })),
    error: (...a) => a.forEach(x => logs.push({ type: 'stderr', msg: fmtArg(x) })),
    info:  (...a) => a.forEach(x => logs.push({ type: 'info',   msg: fmtArg(x) })),
  };
  try {
    new Function('console', code)(fakeConsole);
    logs.forEach(l => logConsole(l.msg, l.type));
    if (!logs.length) logConsole('(no output)', 'system');
    logConsole('JavaScript execution complete.', 'success');
  } catch (e) {
    logs.forEach(l => logConsole(l.msg, l.type));
    logConsole(e.toString(), 'stderr');
  }
}

function fmtArg(val) {
  if (val === null)      return 'null';
  if (val === undefined) return 'undefined';
  if (typeof val === 'object') { try { return JSON.stringify(val, null, 2); } catch { return String(val); } }
  return String(val);
}

/* ══════════════════════════════════════════════════
   TEST RUNNER
   ══════════════════════════════════════════════════ */
function runTests() {
  const testCode = DOM.testCasesText.value.trim();
  if (!testCode) { logConsole('No test cases defined.', 'warn'); return; }

  clearConsole();
  logConsoleSep();
  logRunHeader('Test Cases');

  // Guard: only flush editor when a file is actually open
  if (STATE.activeFile) STATE.files[STATE.activeFile] = aceEditor.getValue();
  const jsCode = STATE.files['script.js'] || '';

  let passed = 0, failed = 0;
  const fakeConsole = {
    log:   (...a) => a.forEach(x => logConsole(fmtArg(x), 'stdout')),
    warn:  (...a) => a.forEach(x => logConsole(fmtArg(x), 'warn')),
    error: (...a) => a.forEach(x => logConsole(fmtArg(x), 'stderr')),
    info:  (...a) => a.forEach(x => logConsole(fmtArg(x), 'info')),
  };

  function assert(condition, message = 'Assertion') {
    if (condition) { passed++; logConsole(`✔ PASS: ${message}`, 'success'); }
    else           { failed++; logConsole(`✖ FAIL: ${message}`, 'stderr');  }
  }
  function assertEquals(a, b, msg) {
    assert(
      JSON.stringify(a) === JSON.stringify(b),
      msg || `Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`
    );
  }

  try {
    new Function('console', 'assert', 'assertEquals', jsCode + '\n' + testCode)(
      fakeConsole, assert, assertEquals
    );
    logConsoleSep();
    logConsole(`Results: ${passed} passed, ${failed} failed.`, failed === 0 ? 'success' : 'stderr');
  } catch (e) {
    logConsole('Test runner error: ' + e.toString(), 'stderr');
  }
}

/* ══════════════════════════════════════════════════
   ZIP EXPORT
   ══════════════════════════════════════════════════ */
async function saveZip() {
  if (STATE.activeFile) STATE.files[STATE.activeFile] = aceEditor.getValue();

  const zip = new JSZip();
  Object.entries(STATE.files).forEach(([name, content]) => zip.file(name, content));
  zip.file('_ide_meta.json', JSON.stringify({
    assignment: DOM.assignmentText.value,
    testCases:  DOM.testCasesText.value,
    activeFile: STATE.activeFile,
    openTabs:   STATE.openTabs,
  }, null, 2));

  try {
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    saveAs(blob, 'project.zip');
    logConsole('Project exported as project.zip', 'success');
  } catch (e) {
    logConsole('ZIP export failed: ' + e.message, 'stderr');
  }
}

/* ══════════════════════════════════════════════════
   DOWNLOAD HELPER
   Each call runs inside its own setTimeout task so the
   browser never sees two programmatic anchor.click()s
   in the same call stack. Multiple files are staggered
   300 ms apart so every download is allowed.
   ══════════════════════════════════════════════════ */
function downloadFile(filename, content, delayMs = 0) {
  return new Promise(resolve => {
    setTimeout(() => {
      const ext  = filename.split('.').pop().toLowerCase();
      const mime = ({
        html: 'text/html', css: 'text/css', js: 'text/javascript',
        py:   'text/x-python', json: 'application/json',
        md:   'text/markdown', ts: 'text/typescript', txt: 'text/plain',
      })[ext] || 'text/plain';
      const blob = new Blob([content], { type: mime + ';charset=utf-8' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url; a.download = filename; a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve();
    }, delayMs);
  });
}

/* ══════════════════════════════════════════════════
   SAVE INDIVIDUAL FILES
   ══════════════════════════════════════════════════ */
function saveIndividualFiles() {
  if (STATE.activeFile) STATE.files[STATE.activeFile] = aceEditor.getValue();

  const fileKeys = Object.keys(STATE.files);
  if (fileKeys.length === 0) { logConsole('No files to save.', 'warn'); return; }

  // Numeric indices as radio values — no filename special-char escaping needed
  const listHTML = fileKeys.map((f, i) =>
    `<label class="save-option">
       <input type="radio" name="save-choice" value="${i}" />
       <span class="save-option-icon">${getFileIcon(f)}</span>
       <span class="save-option-name">${f}</span>
     </label>`
  ).join('');

  showModal(
    '💾 Save File(s)',
    `<p style="margin-bottom:10px;color:var(--text-secondary)">Pick a file to download, or save all at once:</p>
     <div id="save-options">${listHTML}
       <label class="save-option save-option-all">
         <input type="radio" name="save-choice" value="__all__" />
         <span class="save-option-icon">📦</span>
         <span class="save-option-name">All files (downloaded individually)</span>
       </label>
     </div>`,
    () => {
      const chosen = document.querySelector('input[name="save-choice"]:checked');
      if (!chosen) { logConsole('No file selected.', 'warn'); return; }

      if (chosen.value === '__all__') {
        fileKeys.forEach((name, i) => downloadFile(name, STATE.files[name], i * 300));
        logConsole(`Downloading ${fileKeys.length} file(s)…`, 'success');
      } else {
        const name = fileKeys[parseInt(chosen.value, 10)];
        if (name && STATE.files.hasOwnProperty(name)) {
          downloadFile(name, STATE.files[name], 0);
          logConsole(`Downloaded: ${name}`, 'success');
        } else {
          logConsole('File not found.', 'stderr');
        }
      }
    }
  );

  // Pre-select the active file after the modal renders
  setTimeout(() => {
    const idx    = STATE.activeFile ? fileKeys.indexOf(STATE.activeFile) : -1;
    const radios = Array.from(document.querySelectorAll('input[name="save-choice"]'));
    const target = idx >= 0 ? radios.find(r => r.value === String(idx)) : null;
    if (target) target.checked = true;
    else if (radios.length) radios[0].checked = true;
  }, 30);
}

/* ══════════════════════════════════════════════════
   LOAD FILES FROM LOCAL DEVICE
   ══════════════════════════════════════════════════ */
function loadLocalFiles(fileList) {
  if (!fileList || fileList.length === 0) return;

  const supported = ['html', 'css', 'js', 'py', 'json', 'md', 'ts', 'txt'];
  const total     = fileList.length;
  let completed   = 0, skipped = 0;
  const results   = [];

  // Capture intended first-file synchronously — FileReader callbacks are async
  // and may complete in any order; this ensures we always switch to fileList[0].
  const firstFileName = fileList[0].name;

  Array.from(fileList).forEach(file => {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!supported.includes(ext)) {
      logConsole(`Skipped (unsupported): ${file.name}`, 'warn');
      skipped++; completed++;
      if (completed === total) finalizeLoad();
      return;
    }

    const reader = new FileReader();
    reader.onload = e => {
      const name   = file.name;
      const wasNew = !STATE.files.hasOwnProperty(name);
      STATE.files[name] = e.target.result;
      if (wasNew && !STATE.openTabs.includes(name)) STATE.openTabs.push(name);
      STATE.modifiedFiles.add(name);
      results.push({ name, wasNew });
      completed++;
      if (completed === total) finalizeLoad();
    };
    reader.onerror = () => {
      logConsole(`Read error: ${file.name}`, 'stderr');
      skipped++; completed++;
      if (completed === total) finalizeLoad();
    };
    reader.readAsText(file);
  });

  function finalizeLoad() {
    results.forEach(r =>
      logConsole(r.wasNew ? `Loaded: ${r.name}` : `Updated: ${r.name}`, r.wasNew ? 'stdout' : 'info')
    );
    renderFileTree();
    renderTabs();

    // Rebuild Ace session if the active file was among those updated
    if (results.some(r => r.name === STATE.activeFile)) switchToFile(STATE.activeFile);

    // Switch to the first file the user selected
    const target = STATE.files.hasOwnProperty(firstFileName)
      ? firstFileName
      : (results[0]?.name || STATE.activeFile);
    if (target && target !== STATE.activeFile) switchToFile(target);

    scheduleAutoSave();
    logConsole(
      skipped > 0
        ? `Loaded ${results.length} file(s), skipped ${skipped} unsupported.`
        : `Loaded ${results.length} file(s) successfully.`,
      'success'
    );
  }
}

/* ══════════════════════════════════════════════════
   LOAD JSON PROJECT
   ══════════════════════════════════════════════════ */
function loadJsonProject(file) {
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const data = JSON.parse(e.target.result);
      if (!data.files || typeof data.files !== 'object')
        throw new Error('Invalid format — expected { files: { ... } }');

      STATE.files      = data.files;
      STATE.openTabs   = Object.keys(data.files);
      STATE.activeFile = data.activeFile || STATE.openTabs[0] || null;
      STATE.modifiedFiles.clear();

      if (data.assignment) DOM.assignmentText.value = data.assignment;
      if (data.testCases)  DOM.testCasesText.value  = data.testCases;

      renderFileTree();
      renderTabs();
      if (STATE.activeFile) switchToFile(STATE.activeFile);

      persistWorkspace();
      logConsole(`Project loaded: ${STATE.openTabs.length} file(s).`, 'success');
    } catch (err) {
      logConsole('Load failed: ' + err.message, 'stderr');
    }
  };
  reader.readAsText(file);
}

/* ══════════════════════════════════════════════════
   MODAL
   ══════════════════════════════════════════════════ */
function showModal(title, bodyHTML, onConfirm) {
  DOM.modalTitle.textContent = title;
  DOM.modalBody.innerHTML    = bodyHTML;
  DOM.modalOverlay.classList.remove('hidden');

  // Remove any stale keydown handler from a previous modal
  if (showModal._keyHandler) {
    document.removeEventListener('keydown', showModal._keyHandler);
    showModal._keyHandler = null;
  }

  function cleanup() {
    DOM.modalOverlay.classList.add('hidden');
    DOM.modalConfirm.onclick = null;
    DOM.modalCancel.onclick  = null;
    DOM.modalOverlay.onclick = null;
    if (showModal._keyHandler) {
      document.removeEventListener('keydown', showModal._keyHandler);
      showModal._keyHandler = null;
    }
  }

  const handleConfirm = () => { cleanup(); onConfirm(); };
  const handleCancel  = () => { cleanup(); };

  DOM.modalConfirm.onclick = handleConfirm;
  DOM.modalCancel.onclick  = handleCancel;
  DOM.modalOverlay.onclick = e => { if (e.target === DOM.modalOverlay) handleCancel(); };

  // Focus text inputs only — .select() on a radio throws TypeError in Firefox
  const textInp = DOM.modalBody.querySelector('input[type="text"]');
  if (textInp) { textInp.focus(); textInp.select(); }

  const keyHandler = e => {
    if (e.key === 'Enter')  { e.preventDefault(); handleConfirm(); }
    if (e.key === 'Escape') { e.preventDefault(); handleCancel();  }
  };
  showModal._keyHandler = keyHandler;
  document.addEventListener('keydown', keyHandler);
}

/* ── Modal prompts ──────────────────────────────── */
function promptNewFile() {
  showModal(
    '➕ New File',
    `<p>Enter a filename (e.g. <code>app.js</code>, <code>index.html</code>):</p>
     <input type="text" id="new-file-input" placeholder="filename.ext" />`,
    () => {
      const name = ($('new-file-input')?.value || '').trim();
      if (!name) return;
      createFile(name, getDefaultContent(name));
    }
  );
}

function getDefaultContent(name) {
  const ext = name.split('.').pop().toLowerCase();
  return ({
    html: `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>${name}</title>\n</head>\n<body>\n\n</body>\n</html>`,
    css:  `/* ${name} */\n`,
    js:   `// ${name}\n`,
    py:   `# ${name}\n`,
    json: `{\n\n}\n`,
    md:   `# ${name}\n\n`,
  })[ext] || '';
}

function promptRenameFile(name) {
  showModal(
    '✏️ Rename File',
    `<p>Rename <strong>${name}</strong> to:</p>
     <input type="text" id="rename-input" value="${name}" />`,
    () => {
      const newName = ($('rename-input')?.value || '').trim();
      if (newName && newName !== name) renameFile(name, newName);
    }
  );
}

function promptDeleteFile(name) {
  showModal(
    '🗑️ Delete File',
    `<p>Delete <strong>${name}</strong>?<br>This cannot be undone.</p>`,
    () => deleteFile(name)
  );
}

/* ══════════════════════════════════════════════════
   KEYBOARD SHORTCUTS  (global)
   ══════════════════════════════════════════════════ */
document.addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key === 'Enter')                    { e.preventDefault(); runCurrentFile(); }
  if (ctrl && e.key === 's')                        { e.preventDefault(); saveZip();        }
  if (ctrl && e.shiftKey && e.key === 'P')          { e.preventDefault(); togglePreview();  }
});

/* ══════════════════════════════════════════════════
   EVENT LISTENERS
   ══════════════════════════════════════════════════ */
function bindEvents() {
  DOM.btnRun.addEventListener('click', runCurrentFile);
  DOM.btnSaveZip.addEventListener('click', saveZip);
  DOM.btnSaveFiles.addEventListener('click', saveIndividualFiles);

  // Load Files — triggers the body-level input created in init()
  DOM.btnLoadFiles.addEventListener('click', () => DOM.fileInputLocal.click());
  DOM.fileInputLocal.addEventListener('change', e => {
    if (e.target.files.length > 0) {
      loadLocalFiles(e.target.files);
      e.target.value = ''; // allow the same file(s) to be re-selected
    }
  });

  // Load JSON
  DOM.btnLoadJson.addEventListener('click', () => DOM.fileInputJson.click());
  DOM.fileInputJson.addEventListener('change', e => {
    if (e.target.files[0]) { loadJsonProject(e.target.files[0]); e.target.value = ''; }
  });

  // File management
  DOM.btnNewFile.addEventListener('click', promptNewFile);
  DOM.sidebarNewFile.addEventListener('click', promptNewFile);
  DOM.btnRenameFile.addEventListener('click', () => {
    if (STATE.activeFile) promptRenameFile(STATE.activeFile);
    else logConsole('No file selected to rename.', 'warn');
  });
  DOM.btnDeleteFile.addEventListener('click', () => {
    if (STATE.activeFile) promptDeleteFile(STATE.activeFile);
    else logConsole('No file selected to delete.', 'warn');
  });

  // Preview
  DOM.btnTogglePreview.addEventListener('click', () => togglePreview());
  DOM.btnClosePreview.addEventListener('click',  () => togglePreview(false));
  DOM.btnRefreshPreview.addEventListener('click', runPreview);

  // Toggle side panels
  DOM.btnTogglePanels.addEventListener('click', () => {
    STATE.panelsVisible = !STATE.panelsVisible;
    DOM.workspace.classList.toggle('panels-hidden', !STATE.panelsVisible);
    ['sidebar', 'left-panel', 'right-panel'].forEach(id => {
      const el = $(id);
      if (el) el.style.display = STATE.panelsVisible ? '' : 'none';
    });
    setTimeout(() => aceEditor.resize(), 50);
  });

  DOM.btnClearConsole.addEventListener('click', clearConsole);
  DOM.btnRunTests.addEventListener('click', runTests);

  DOM.assignmentText.addEventListener('input', scheduleAutoSave);
  DOM.testCasesText.addEventListener('input',  scheduleAutoSave);

  // Keep Ace the correct size when the center panel changes dimensions
  new ResizeObserver(() => aceEditor && aceEditor.resize()).observe($('center-panel'));
}

/* ══════════════════════════════════════════════════
   INIT
   ══════════════════════════════════════════════════ */
function init() {

  /* 1 ── Build all DOM refs after the document is fully parsed ── */
  DOM.workspace         = $('workspace');
  DOM.fileTree          = $('file-tree');
  DOM.editorTabs        = $('editor-tabs');
  DOM.aceContainer      = $('ace-editor');
  DOM.consoleOutput     = $('console-output');
  DOM.previewPanel      = $('preview-panel');
  DOM.previewIframe     = $('preview-iframe');
  DOM.previewUrlFile    = $('preview-url-filename');
  DOM.modalOverlay      = $('modal-overlay');
  DOM.modalTitle        = $('modal-title');
  DOM.modalBody         = $('modal-body');
  DOM.modalConfirm      = $('modal-confirm');
  DOM.modalCancel       = $('modal-cancel');
  DOM.statusFilename    = $('status-filename');
  DOM.statusLang        = $('status-lang');
  DOM.statusCursor      = $('status-cursor');
  DOM.statusAutosave    = $('status-autosave');
  DOM.assignmentText    = $('assignment-text');
  DOM.testCasesText     = $('test-cases-text');
  DOM.btnRun            = $('btn-run');
  DOM.btnSaveZip        = $('btn-save-zip');
  DOM.btnSaveFiles      = $('btn-save-files');
  DOM.btnLoadFiles      = $('btn-load-files');
  DOM.btnLoadJson       = $('btn-load-json');
  DOM.btnNewFile        = $('btn-new-file');
  DOM.btnRenameFile     = $('btn-rename-file');
  DOM.btnDeleteFile     = $('btn-delete-file');
  DOM.btnTogglePreview  = $('btn-toggle-preview');
  DOM.btnTogglePanels   = $('btn-toggle-panels');
  DOM.btnClearConsole   = $('btn-clear-console');
  DOM.btnRefreshPreview = $('btn-refresh-preview');
  DOM.btnClosePreview   = $('btn-close-preview');
  DOM.sidebarNewFile    = $('sidebar-new-file');
  DOM.btnRunTests       = $('btn-run-tests');

  /* 2 ── Create file inputs on document.body ─────────────────────
     File inputs inside flex/grid containers can be silently blocked
     when triggered via .click() from JS.  Body-level inputs are
     always triggerable from any trusted-event call stack.         */
  function makeFileInput(id, accept, multiple) {
    let el = $(id);
    if (!el) {
      el           = document.createElement('input');
      el.type      = 'file';
      el.id        = id;
      el.accept    = accept;
      if (multiple) el.multiple = true;
      el.style.cssText = 'position:fixed;top:-999px;left:-999px;opacity:0;pointer-events:none;';
      document.body.appendChild(el);
    }
    return el;
  }
  DOM.fileInputLocal = makeFileInput('file-input-local',     '.html,.css,.js,.py,.json,.md,.ts,.txt', true);
  DOM.fileInputJson  = makeFileInput('file-input-json-body', '.json',                                 false);

  /* 3 ── Initialise Ace editor ────────────────────────────────── */
  initAce();

  /* 4 ── Restore workspace, or start empty ────────────────────── */
  const restored = restoreWorkspace();
  if (!restored) {
    STATE.files      = {};
    STATE.openTabs   = [];
    STATE.activeFile = null;
  }

  /* 5 ── Render UI ────────────────────────────────────────────── */
  renderFileTree();
  renderTabs();

  if (STATE.activeFile && STATE.files[STATE.activeFile] !== undefined) {
    switchToFile(STATE.activeFile);
  } else if (Object.keys(STATE.files).length > 0) {
    switchToFile(Object.keys(STATE.files)[0]);
  } else {
    aceEditor.setValue('', -1);
    aceEditor.setReadOnly(true);
    updateStatusBar(null);
  }

  /* 6 ── Bind events ──────────────────────────────────────────── */
  bindEvents();

  /* 7 ── Register Ctrl+Enter inside Ace (after editor exists) ─── */
  aceEditor.commands.addCommand({
    name:    'runFile',
    bindKey: { win: 'Ctrl-Enter', mac: 'Command-Enter' },
    exec:    runCurrentFile,
  });
  setupColorPicker();
  logConsole('IDE ready. Press Ctrl+Enter to run.', 'system');
}

// ── Bootstrap ───────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', init);
/* ══════════════════════════════════════════════════
   COLOR PICKER LOGIC
   ══════════════════════════════════════════════════ */
function setupColorPicker() {
  const picker = $('hidden-color-picker');
  let targetRange = null;

  aceEditor.container.addEventListener('contextmenu', (e) => {
    const pos = aceEditor.getCursorPosition();
    const line = aceEditor.session.getLine(pos.row);
    const hexRegex = /#[0-9a-fA-F]{3,6}/g;
    let match;
    
    while ((match = hexRegex.exec(line)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      
      if (pos.column >= start && pos.column <= end) {
        e.preventDefault(); 
        
        const Range = ace.require('ace/range').Range;
        targetRange = new Range(pos.row, start, pos.row, end);
        
        // Ensure the picker has the current color
        picker.value = match[0].length === 4 ? expandHex(match[0]) : match[0];

        // Trigger the click in a new task to ensure the UI centers correctly
        setTimeout(() => {
            picker.click();
        }, 10);
        
        return;
      }
    }
  });

  picker.addEventListener('input', () => {
    if (targetRange) {
      const newColor = picker.value;
      aceEditor.session.replace(targetRange, newColor);
      targetRange.end.column = targetRange.start.column + newColor.length;
      
      // OPTIONAL: Auto-run the preview as you pick the color
      // runPreview(); 
    }
  });
}

function expandHex(hex) {
  return "#" + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
}