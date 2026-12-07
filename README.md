# WoodCAD

A simple 3D design tool for hobby woodworkers. You build with boards from a big-box lumber library (a nominal 1x3 is
really 3/4" × 2-1/2"), connect them with joints, and get a cut list and a printable overall drawing. Joints work out
each part's cut length from what you see, so you place parts where they appear in the finished piece.

The full plan and the decisions behind it are in [DESIGN.md](DESIGN.md).

## What you need

- **Node.js 22.12 or later** (or 20.19+), which comes with npm. On a Mac: `brew install node`.
- **A web browser.** Chrome or Edge is best: they can save straight over the project file and pick up changes made
  to it by other programs. Safari and Firefox work, but each Export downloads a new copy.
- **Optional:** a Claude API key for the built-in assistant (get one at console.anthropic.com).

The packages it uses come from npm (see [package.json](package.json)):

| Package | What it's for |
|---|---|
| `react`, `react-dom` | The user interface |
| `three`, `@react-three/fiber`, `@react-three/drei` | The 3D view |
| `manifold-3d` | Solid shapes: tenons, dados, mortises and other cuts |
| `zustand` | The app's state (the project, the selection, undo) |
| `@anthropic-ai/sdk` | The AI assistant |
| `@modelcontextprotocol/sdk` | The MCP server for Claude Desktop and Claude Code |
| `vite`, `typescript`, `tsx`, `vitest` | Building, running scripts and testing (development only) |

## Running it

Install the packages once:

```bash
npm install
```

Start the app, then open http://localhost:5173 in your browser:

```bash
npm run dev
```

Other commands:

| Command | What it does |
|---|---|
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks the TypeScript |
| `npm run build` | Builds a static copy of the app into `dist/` |
| `npm run cutlist -- project.json` | Prints a project's cut list |
| `npm run drawing -- project.json > drawing.svg` | Writes a project's drawing as SVG |
| `npm run assistant -- project.json "make it 2 inches wider"` | Asks the assistant for a change from the command line (needs `ANTHROPIC_API_KEY`) |
| `npm run mcp` | Starts the MCP server (Claude Desktop or Claude Code start it themselves; see below) |

Example projects are in the app's Examples menu and in `fixtures/`.

## Using it

- **Mouse:** drag a part to slide it, drag on empty space to select with a box, right-drag to orbit, middle-drag to
  pan, and scroll to zoom.
- **Joints and hinges:** Shift-click two parts or assemblies, then pick a joint or hinge in the panel on the right.
- **Assemblies:** Shift-click several items, then Group (⌘G).
- **Hiding:** select a part or assembly and click Hide in the panel on the right, or press H, to take it out of the 3D
  view so you can see inside. It stays in the cut list and the drawings. Hidden items are listed on the Project page
  (click empty space) with a Show button for each.
- **Files:** projects are plain `.json` files. Open… reads one. Export (⌘S) writes the project back to its file, and
  Save As… writes it to a new one.
- **Assistant:** open the Assistant tab, paste your Claude API key, and describe what to build or change. The key is
  kept in this browser only. While Claude works, editing is paused, and its whole change is one step you can undo.

## Claude Desktop and Claude Code (MCP)

Chatting in Claude Desktop or Claude Code is billed to your Claude plan, not an API key. With the WoodCAD MCP server
set up, Claude there can change the project you have open in WoodCAD:

1. Set up the server once (below).
2. Run WoodCAD (`npm run dev`) and open it in any browser.
3. Ask in Claude Desktop or Claude Code, e.g. "In WoodCAD, make the selected shelf 2 inches longer."

The Assistant tab shows a green "Linked" line when the link is up. Claude sees the project and what you have
selected, and its changes show up as you watch. While it works, hand edits pause (you can still look around), and
each burst of its changes is one step for Undo. With several WoodCAD windows open, only the one you used last is
linked. Only one Claude app at a time can link: if both Claude Desktop and Claude Code are running, the one started
first gets it.

Claude can also work on a project file that isn't open in WoodCAD (ask it to open the file by its path). It then
saves the file after every change, and WoodCAD in Chrome or Edge picks up changes to a file it has open.

- **Claude Code:** `.mcp.json` in this folder registers the server. Claude Code asks you to approve it the first
  time.
- **Claude Desktop:** add this to `~/Library/Application Support/Claude/claude_desktop_config.json`, then restart
  Claude Desktop. Change the path if your copy is somewhere else.

  ```json
  {
    "mcpServers": {
      "woodcad": {
        "command": "/opt/homebrew/bin/npm",
        "args": ["run", "--silent", "--prefix", "/Users/rick/3d woodworking", "mcp"]
      }
    }
  }
  ```

## Where things are

| Folder | What's in it |
|---|---|
| `src/core` | The project model, joints, hinges, the solver, the cut list and the edit operations |
| `src/geometry` | Solid shapes built with manifold-3d |
| `src/drawing` | The printable drawing |
| `src/ui` | The React app |
| `src/ai` | The assistant: its prompt and tools |
| `src/mcp` | The MCP server |
| `src/cli` | Command-line scripts |
| `test` | Tests |
| `fixtures` | Example projects |

## TODO

- **Desktop app.** We may want to turn this into a desktop app at some point, probably with Tauri (milestone 8 in
  DESIGN.md). That would give native Open and Save dialogs, keep the API key in the macOS Keychain, and let the app
  run without a browser or a dev server.
