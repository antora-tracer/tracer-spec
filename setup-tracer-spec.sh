#!/bin/bash
# setup-tracer-spec.sh
# Quick setup script for Tracer Spec Workflow

set -e

REPO_URL="${REPO_URL:-https://github.com/rattermeyer/tracer-spec.git}"
INSTALL_DIR="${1:-tracer-spec}"
ANTORA_TRACER_PATH="${ANTORA_TRACER_PATH:-/home/richard/devel/git/antora-tracer}"

echo "🚀 Setting up Tracer Spec Workflow..."
echo ""

# Check prerequisites
echo "Checking prerequisites..."
command -v node >/dev/null 2>&1 || { echo "❌ Node.js not found"; exit 1; }
command -v git >/dev/null 2>&1 || { echo "❌ Git not found"; exit 1; }
[ -d "$ANTORA_TRACER_PATH" ] || { echo "❌ antora-tracer not found at $ANTORA_TRACER_PATH"; exit 1; }
echo "✅ Prerequisites OK"
echo ""

# Clone the template
echo "Cloning Tracer Spec Workflow template..."
git clone "$REPO_URL" "$INSTALL_DIR"
cd "$INSTALL_DIR"
echo "✅ Template cloned"
echo ""

# Install dependencies
echo "Installing npm dependencies..."
npm install --silent
echo "✅ Dependencies installed"
echo ""

# Skills for a new project are installed by `tspec init --tools <ids>`
# (default: oh-my-pi, claude, agents). The cloned example ships them in
# ./skills/ for reference.
echo ""

# The example attaches a technique skill to four stages in tspec.yml, and
# `tspec check --all` reports a stage key no project harness directory holds.
# Install the workflow skills at project scope so the mapping resolves.
echo "Installing workflow skills at project scope..."
npx --no-install tspec install --scope project --tools agents
echo "✅ Workflow skills installed"
echo ""

# Validate the example
echo "Validating the example graph..."
node "$ANTORA_TRACER_PATH/lib/src/cli.js" validate -i docs --config traceability.yml >/dev/null 2>&1
echo "✅ Graph validation passed"
echo ""

echo "════════════════════════════════════════════════════════"
echo "✅ Tracer Spec Workflow installed successfully!"
echo "════════════════════════════════════════════════════════"
echo ""
echo "Next steps:"
echo ""
echo "1. Customize for your project:"
echo "   • Edit docs/modules/specs/pages/*.adoc with your own artifacts"
echo "   • Update README.adoc, docs/antora.yml with your project name"
echo ""
echo "2. Use the workflow:"
echo "   pi tspec-new-change \"your feature idea\""
echo ""
echo "3. Validate frequently:"
echo "   npm run validate"
echo ""
echo "4. Build the documentation site:"
echo "   npm run build"
echo ""
echo "5. Read the docs:"
echo "   • ./README.adoc — Installation and configuration"
echo "   • ./docs/modules/specs/pages/getting-started.adoc — Tutorial"
echo "   • ./docs/modules/specs/pages/workflow/ — Workflow details"
echo ""
