# Framecut — Local-First AI Video Editor

**Live Website:** [https://umeshchandra0980.github.io/framecut-site/](https://umeshchandra0980.github.io/framecut-site/)
**Live Video Editor App (Mobile & Desktop PWA):** [https://umeshchandra0980.github.io/framecut-site/studio/](https://umeshchandra0980.github.io/framecut-site/studio/)

Framecut is a free, local-first multi-track video editor built for filmmakers, creators, and AI agents. Cut manually on a responsive timeline, grade with `.cube` LUTs and 294 effects, generate offline captions, or drive timelines over stdio MCP — with zero accounts, zero watermarks, and zero footage uploads.

## Guides & Pages

- **[Home — Interactive Studio Tour](https://umeshchandra0980.github.io/framecut-site/)**
- **[MCP Video Editing Server Guide](https://umeshchandra0980.github.io/framecut-site/mcp-video-agent.html)** — Claude Desktop, Claude Code & Cursor JSON configs, workflows, and MCP vs FFmpeg comparison
- **[Local-First AI Video Editor](https://umeshchandra0980.github.io/framecut-site/ai-video-editor.html)** — Ollama / LM Studio setup, visual frame checks, prompt recipes, and single-turn undo
- **[Compare Video Editors](https://umeshchandra0980.github.io/framecut-site/compare.html)** — Honest side-by-side matrix: local-first studio vs cloud SaaS and freemium editors
- **[Free Video Editor Without Watermark](https://umeshchandra0980.github.io/framecut-site/free-video-editor-no-watermark.html)**
- **[Offline Auto Captions & SRT Generator](https://umeshchandra0980.github.io/framecut-site/auto-captions.html)**
- **[Local & Offline Video Editor](https://umeshchandra0980.github.io/framecut-site/local-video-editor.html)**
- **[Features & Technical Specifications](https://umeshchandra0980.github.io/framecut-site/features.html)**
- **[Public Roadmap](https://umeshchandra0980.github.io/framecut-site/roadmap.html)**

## Headless MCP Quick Start

```json
{
  "mcpServers": {
    "framecut": {
      "command": "framecut",
      "args": ["mcp", "/Users/you/Movies/LaunchDemo"]
    }
  }
}
```

## SEO & AI Search (GEO)

- Sitemap: [sitemap.xml](https://umeshchandra0980.github.io/framecut-site/sitemap.xml)
- AI crawler summary: [llms.txt](https://umeshchandra0980.github.io/framecut-site/llms.txt)
- Robots: [robots.txt](https://umeshchandra0980.github.io/framecut-site/robots.txt)