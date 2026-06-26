#!/bin/bash
# inspector-setup.sh
# Run this once to connect the inspector MCP to Claude Desktop and Cursor

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MCP_PATH="$SCRIPT_DIR/inspector-mcp.js"

echo ""
echo "✦ Inspector MCP Setup"
echo "─────────────────────"
echo ""
echo "MCP server path: $MCP_PATH"
echo ""

MCP_CONFIG="{
  \"mcpServers\": {
    \"inspector\": {
      \"command\": \"node\",
      \"args\": [\"$MCP_PATH\"]
    }
  }
}"

# ── Claude Desktop ──
CLAUDE_CONFIG="$HOME/Library/Application Support/Claude/claude_desktop_config.json"
CLAUDE_DIR="$(dirname "$CLAUDE_CONFIG")"

if [ -d "$CLAUDE_DIR" ]; then
  if [ -f "$CLAUDE_CONFIG" ]; then
    echo "⚠️  Claude Desktop config already exists at:"
    echo "   $CLAUDE_CONFIG"
    echo ""
    echo "   Add this manually to your mcpServers section:"
    echo "   \"inspector\": {"
    echo "     \"command\": \"node\","
    echo "     \"args\": [\"$MCP_PATH\"]"
    echo "   }"
  else
    echo "$MCP_CONFIG" > "$CLAUDE_CONFIG"
    echo "✓ Claude Desktop config written to:"
    echo "  $CLAUDE_CONFIG"
  fi
  echo ""
else
  echo "─ Claude Desktop not found, skipping"
  echo ""
fi

# ── Cursor ──
CURSOR_CONFIG="$HOME/.cursor/mcp.json"
CURSOR_DIR="$HOME/.cursor"

if [ -d "$CURSOR_DIR" ]; then
  if [ -f "$CURSOR_CONFIG" ]; then
    echo "⚠️  Cursor MCP config already exists at:"
    echo "   $CURSOR_CONFIG"
    echo ""
    echo "   Add this manually to your mcpServers section:"
    echo "   \"inspector\": {"
    echo "     \"command\": \"node\","
    echo "     \"args\": [\"$MCP_PATH\"]"
    echo "   }"
  else
    echo "$MCP_CONFIG" > "$CURSOR_CONFIG"
    echo "✓ Cursor config written to:"
    echo "  $CURSOR_CONFIG"
  fi
  echo ""
else
  echo "─ Cursor config dir not found, skipping"
  echo ""
fi

echo "─────────────────────"
echo ""
echo "Next steps:"
echo "  1. Restart Claude Desktop and/or Cursor"
echo "  2. Run your dev server: npm run dev"
echo "  3. In Claude or Cursor, say: 'make the h1 bigger'"
echo ""
