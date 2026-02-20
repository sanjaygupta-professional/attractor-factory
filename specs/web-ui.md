# NLSpec: Web UI

## Goal
Implement a clean, functional web interface for the DBA Gen AI Professor that lets a professor type a question, select a response mode, view the AI-generated answer with citations, and explore retrieved source chunks. The UI is served as static files by Hono, uses vanilla HTML/CSS/JS (no framework), and renders markdown answers using marked.js from CDN.

## Requirements

### File Locations
- `src/public/index.html` — main page (served at `/`)
- `src/public/style.css` — all styles
- `src/public/app.js` — all client JavaScript

### Hono Static File Serving (src/index.ts)

```typescript
import { serveStatic } from 'hono/bun'

app.use('/public/*', serveStatic({ root: './src' }))
app.get('/', (c) => c.html(Bun.file('./src/public/index.html').text()))
```

### Page Layout (index.html)

```
┌─────────────────────────────────────────────────────────┐
│  🎓 DBA Gen AI Professor                    [● 243 docs] │
│  Lesson Preparation Assistant                            │
├─────────────────────────────────────────────────────────┤
│                                                          │
│  Ask a question:                                         │
│  ┌─────────────────────────────────────────────────┐   │
│  │ How does transformer self-attention work?        │   │
│  └─────────────────────────────────────────────────┘   │
│                                                          │
│  Mode: [Explain ▼] [Teaching Plan] [Quiz] [Connect] [Research] │
│                                                          │
│  Filter: All Sessions ▼   All Sources ▼                 │
│                                                          │
│  [Ask Professor]                                         │
│                                                          │
├─────────────────────────────────────────────────────────┤
│  ANSWER                          SOURCES (8 retrieved)  │
│  ─────────────────────           ─────────────────────  │
│  ## Self-Attention Mechanism     [1] Session 2 – Trans  │
│                                  Score: 0.934           │
│  Self-attention allows each      lecture-note           │
│  position in the sequence...                            │
│  [1][3]                          [2] Attention Is All   │
│                                  Score: 0.891           │
│  ### Teaching Approach           paper                  │
│  Use the "cocktail party"...     ...                    │
│                                                          │
│  CITATIONS                                              │
│  [1] Session 2 – Transformers (lecture-note)            │
│  [3] Attention Is All You Need (paper)                  │
└─────────────────────────────────────────────────────────┘
```

### Full HTML Structure (src/public/index.html)

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DBA Gen AI Professor</title>
  <link rel="stylesheet" href="/public/style.css">
  <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
</head>
<body>
  <header class="app-header">
    <div class="header-left">
      <h1>🎓 DBA Gen AI Professor</h1>
      <p class="subtitle">Lesson Preparation Assistant</p>
    </div>
    <div class="header-right">
      <span class="status-badge" id="status-badge">Checking...</span>
    </div>
  </header>

  <main class="main-layout">
    <!-- Query Panel -->
    <section class="query-panel">
      <div class="query-input-group">
        <label for="query-input">Ask a question:</label>
        <textarea 
          id="query-input" 
          placeholder="e.g. How does self-attention work? How should I teach RAG to business students?"
          rows="3"
        ></textarea>
      </div>

      <div class="controls-row">
        <div class="mode-selector">
          <label>Mode:</label>
          <div class="mode-buttons" id="mode-buttons">
            <button class="mode-btn active" data-mode="explain">Explain</button>
            <button class="mode-btn" data-mode="teaching-plan">Teaching Plan</button>
            <button class="mode-btn" data-mode="quiz-questions">Quiz</button>
            <button class="mode-btn" data-mode="connect">Connect</button>
            <button class="mode-btn" data-mode="research-angle">Research</button>
          </div>
        </div>

        <div class="filter-row">
          <label>Session:</label>
          <select id="session-filter">
            <option value="">All Sessions</option>
            <option value="1">Session 1</option>
            <option value="2">Session 2</option>
            <option value="3">Session 3</option>
            <option value="4">Session 4</option>
            <option value="5">Session 5</option>
            <option value="6">Session 6</option>
          </select>

          <label>Source:</label>
          <select id="source-filter">
            <option value="">All Sources</option>
            <option value="lecture-note">Lecture Notes</option>
            <option value="slide">Slides</option>
            <option value="paper">Research Papers</option>
            <option value="assignment">Assignment</option>
          </select>
        </div>

        <button class="ask-button" id="ask-button" onclick="askProfessor()">
          Ask Professor
        </button>
      </div>

      <!-- Example queries -->
      <div class="example-queries">
        <span class="examples-label">Try:</span>
        <button class="example-btn" onclick="setQuery(this.textContent)">How does self-attention work?</button>
        <button class="example-btn" onclick="setQuery(this.textContent)">Teach RAG to business students</button>
        <button class="example-btn" onclick="setQuery(this.textContent)">What makes BERT different from GPT?</button>
        <button class="example-btn" onclick="setQuery(this.textContent)">Quiz questions on transformers</button>
      </div>
    </section>

    <!-- Results Panel (hidden initially) -->
    <section class="results-panel" id="results-panel" style="display:none">
      <div class="results-layout">
        <!-- Answer column -->
        <div class="answer-column">
          <div class="column-header">
            <h2>Answer</h2>
            <span class="mode-label" id="mode-label"></span>
          </div>
          <div class="answer-content" id="answer-content"></div>
          <div class="citations-section" id="citations-section"></div>
        </div>

        <!-- Sources column -->
        <div class="sources-column">
          <div class="column-header">
            <h2>Sources</h2>
            <span class="source-count" id="source-count"></span>
          </div>
          <div class="sources-list" id="sources-list"></div>
        </div>
      </div>

      <div class="meta-bar" id="meta-bar"></div>
    </section>

    <!-- Loading state -->
    <div class="loading-overlay" id="loading-overlay" style="display:none">
      <div class="spinner"></div>
      <p id="loading-message">Retrieving course materials...</p>
    </div>

    <!-- Error state -->
    <div class="error-banner" id="error-banner" style="display:none">
      <span id="error-message"></span>
      <button onclick="hideError()">✕</button>
    </div>
  </main>

  <script src="/public/app.js?v=1"></script>
</body>
</html>
```

### JavaScript (src/public/app.js)

```javascript
// State
let currentMode = 'explain'

// Initialize
document.addEventListener('DOMContentLoaded', () => {
  checkHealth()
  // Mode button selection
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'))
      btn.classList.add('active')
      currentMode = btn.dataset.mode
    })
  })
  // Ctrl+Enter to submit
  document.getElementById('query-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) askProfessor()
  })
})

async function checkHealth() {
  try {
    const res = await fetch('/api/health')
    const data = await res.json()
    const badge = document.getElementById('status-badge')
    if (data.status === 'ok') {
      badge.textContent = `● ${data.docCount} chunks`
      badge.className = 'status-badge status-ok'
    } else {
      badge.textContent = '● No data'
      badge.className = 'status-badge status-warn'
    }
  } catch {
    document.getElementById('status-badge').textContent = '● Offline'
    document.getElementById('status-badge').className = 'status-badge status-error'
  }
}

async function askProfessor() {
  const query = document.getElementById('query-input').value.trim()
  if (!query) return

  const session = document.getElementById('session-filter').value
  const sourceType = document.getElementById('source-filter').value

  showLoading('Embedding query...')
  hideError()
  document.getElementById('results-panel').style.display = 'none'

  try {
    updateLoadingMessage('Retrieving course materials...')
    const body = {
      query,
      mode: currentMode,
      topK: 8,
      filter: {}
    }
    if (session) body.filter.sessionNumber = parseInt(session)
    if (sourceType) body.filter.sourceType = sourceType
    if (Object.keys(body.filter).length === 0) delete body.filter

    updateLoadingMessage('Generating professor response...')
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })

    if (!res.ok) {
      const err = await res.json()
      throw new Error(err.error ?? `HTTP ${res.status}`)
    }

    const data = await res.json()
    hideLoading()
    renderResults(data)
  } catch (err) {
    hideLoading()
    showError(err.message)
  }
}

function renderResults({ retrieval, generation }) {
  // Answer
  document.getElementById('answer-content').innerHTML =
    marked.parse(generation.answer)

  // Mode label
  const modeLabels = {
    'explain': 'Explanation',
    'teaching-plan': 'Teaching Plan',
    'quiz-questions': 'Quiz Questions',
    'connect': 'Connections',
    'research-angle': 'Research Angle'
  }
  document.getElementById('mode-label').textContent = modeLabels[generation.mode] ?? generation.mode

  // Citations
  const citEl = document.getElementById('citations-section')
  if (generation.citations.length > 0) {
    citEl.innerHTML = '<h3>Citations</h3><ul class="citations-list">' +
      generation.citations.map(c =>
        `<li><strong>[${c.rank}]</strong> ${escHtml(c.label)}</li>`
      ).join('') + '</ul>'
  } else {
    citEl.innerHTML = ''
  }

  // Sources
  document.getElementById('source-count').textContent =
    `${retrieval.results.length} retrieved`

  const sourcesList = document.getElementById('sources-list')
  sourcesList.innerHTML = retrieval.results.map(r => `
    <div class="source-card ${isUsedCitation(generation.citations, r.rank) ? 'source-cited' : ''}">
      <div class="source-header">
        <span class="source-rank">[${r.rank}]</span>
        <span class="source-score">Score: ${r.score}</span>
        <span class="source-type source-type-${r.sourceType}">${r.sourceType}</span>
      </div>
      <div class="source-title">${escHtml(r.title)}</div>
      ${r.sessionNumber ? `<div class="source-session">Session ${r.sessionNumber}</div>` : ''}
      <div class="source-text">${escHtml(r.text.slice(0, 300))}${r.text.length > 300 ? '...' : ''}</div>
    </div>
  `).join('')

  // Meta bar
  document.getElementById('meta-bar').textContent =
    `Retrieved in ${retrieval.retrievalTimeMs}ms | Generated in ${generation.generationTimeMs}ms | Model: ${generation.modelUsed}`

  document.getElementById('results-panel').style.display = 'block'
  document.getElementById('results-panel').scrollIntoView({ behavior: 'smooth' })
}

function isUsedCitation(citations, rank) {
  return citations.some(c => c.rank === rank)
}

function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}

function setQuery(text) {
  document.getElementById('query-input').value = text
  document.getElementById('query-input').focus()
}

function showLoading(msg) {
  document.getElementById('loading-message').textContent = msg
  document.getElementById('loading-overlay').style.display = 'flex'
  document.getElementById('ask-button').disabled = true
}

function updateLoadingMessage(msg) {
  document.getElementById('loading-message').textContent = msg
}

function hideLoading() {
  document.getElementById('loading-overlay').style.display = 'none'
  document.getElementById('ask-button').disabled = false
}

function showError(msg) {
  document.getElementById('error-message').textContent = msg
  document.getElementById('error-banner').style.display = 'flex'
}

function hideError() {
  document.getElementById('error-banner').style.display = 'none'
}
```

### CSS Design System (src/public/style.css)

Design tokens:
```css
:root {
  --primary: #2563eb;       /* Blue */
  --primary-dark: #1d4ed8;
  --success: #16a34a;
  --warn: #d97706;
  --error: #dc2626;
  --bg: #f8fafc;
  --surface: #ffffff;
  --border: #e2e8f0;
  --text: #1e293b;
  --text-muted: #64748b;
  --radius: 8px;
  --shadow: 0 1px 3px rgba(0,0,0,0.1);
}
```

Key layout rules:
- `.main-layout`: max-width 1400px, centered, padding 24px
- `.results-layout`: CSS Grid, two columns (answer: 60%, sources: 40%), gap 24px
- `.source-card`: white card, border, rounded, highlighted gold border if `.source-cited`
- `.source-type-lecture-note`: blue badge; `.source-type-slide`: purple; `.source-type-paper`: green; `.source-type-assignment`: orange
- Answer markdown: style `h1-h3` with dark text, `code` with mono font, `strong` bold
- Loading spinner: CSS-only, centered, with backdrop
- Mode buttons: pill-style, active state with primary background
- Responsive: stack answer/sources vertically on screens < 900px

## Interface
- GET `/` — serves index.html
- GET `/public/style.css` — stylesheet
- GET `/public/app.js` — JavaScript
- The UI calls `GET /api/health` on load and `POST /api/ask` for queries

## Constraints
- No npm/bundler for frontend — all CDN or vanilla
- `marked.js` from CDN for markdown rendering (include in `<head>`)
- Always use `?v=1` cache-buster on local script/style tags (increment if changed)
- Error states must be visible and actionable — tell user if ingestion is needed
- The loading overlay must block interaction while a request is in flight
- Cited sources must be visually highlighted in the sources panel (gold/accent border)
- Mobile-friendly minimum: readable on 375px wide screens (stack layout)

## Examples
```
User types: "How should I teach BERT to MBA students?"
Selects mode: "Teaching Plan"
Clicks "Ask Professor"

Loading → "Embedding query..." → "Retrieving course materials..." → "Generating..."

Result shows:
- Left: Full markdown teaching plan with [1][4] citations
- Right: 8 source cards, [1] and [4] highlighted with gold border
- Bottom: "Retrieved in 312ms | Generated in 2847ms | Model: gemini-2.0-flash"
```
