#!/usr/bin/env bash
# Cloudflare Pages build (the dashboard build command runs this script).
# The Pages image installs the pnpm version from `packageManager`.
set -euo pipefail
pnpm install --frozen-lockfile
pnpm web:build:prod
cp packages/suite-web/.cloudflare/* web/.webpack/
# Pages answers an unknown address with this page and status 404. Without it a file that is gone, e.g.
# of an older build, gets index.html with status 200, which browsers and Cloudflare keep as the file.
cp web/.webpack/index.html web/.webpack/404.html
