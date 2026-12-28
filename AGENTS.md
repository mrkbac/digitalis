# AGENTS.md

This file helps AI coding agents work effectively in the Digitalis monorepo.

## Quick Start

- Use Node.js 26+.
- Install pnpm, then the dependencies (pnpm switches to the version pinned in `package.json`):

```sh
npm install --global pnpm
pnpm install
```

- Use pnpm commands only (not npm or Yarn).

## Core Commands

- Lint and auto-fix: `pnpm lint`
- CI lint mode: `pnpm lint:ci`
- Unit tests: `pnpm test` (whole repo; with parallel sessions use targeted runs, see Parallel Sessions)
- Coverage: `pnpm test:coverage`
- Type check (from contributing guide): `pnpm typecheck` (runs [tsrs](https://github.com/oxc-project/tsrs), a Rust port of the TypeScript 7 compiler with the same diagnostics)
- Build internal packages: `pnpm build:packages`

Web app development:

```sh
pnpm web:serve
```

E2E tests: `pnpm test:e2e:web`

## Monorepo Map

- `packages/suite-base/`: Shared core UI and logic
- `packages/suite-web/`: Web app / PWA (`rspack.config.ts`, `src/entrypoint.tsx`, Cloudflare `_headers`/`_redirects` in `.cloudflare/`); builds to `web/.webpack`
- `functions/`: Cloudflare Pages Functions, one route per file (no tests in here: every file becomes a route). `packages/suite-web/src/worker.ts` serves the same routes on the Cloudflare Worker (`wrangler.jsonc`)
- `packages/suite/`: Extension API types
- `e2e/`: Playwright end-to-end tests
- `ci/`: CI and repository maintenance scripts
- `chrome-extension/`: Chrome extension that lets https://digitalis.marko.im connect to plain `ws://` servers (mixed-content proxy)

## High-Impact Conventions

- Follow TypeScript strict patterns; avoid `any` unless necessary.
- Prefer `undefined` over `null` (except where React APIs require otherwise).
- Style components with CSS Modules (`Component.module.css`) and the variables of `packages/theme/src/theme.css`. Use inline styles only for values that change at runtime.
- Keep component structure consistent with the contributing guide (`index.tsx`, component file, `types.ts`, `constants.ts`, `*.module.css`, tests).
- New source files start with `// SPDX-License-Identifier: MPL-2.0` (oxlint adds it). Keep existing copyright lines in other files as they are.
- If changing UI behavior, validate it in the running web app.

## UI Consistency

- Follow [`DESIGN.md`](DESIGN.md), the design language, for all UI. Its values live in `packages/theme`; the `@digitalis/design-tokens` lint rule rejects others. Reuse existing components, the controls in `packages/suite-base/src/ui` (our own, on Base UI; read its `README.md`), and theme tokens for typography, colors, spacing, borders, and icons.
- Match the alignment, sizing, and information density of neighboring panels. Do not introduce separate branding or a bespoke visual style unless the user explicitly requests it.
- Preserve existing UI terminology and the selected interface language; use the project's localization patterns for new text.

## Testing Guidance

- Add or update tests with code changes.
- Prefer targeted test runs while iterating; run broader suites before finishing.
- Unit tests use Vitest and are typically colocated with source files (`*.test.ts` / `*.test.tsx`).
- E2E tests use Playwright and follow `{feature-name}.{platform}.spec.ts`.

## Agent Guardrails

- Do not edit generated outputs unless the task explicitly requires it:
  - `coverage/`
  - `storybook-static/`
  - `dist/`
  - `.webpack/`
  - `test-results/`
  - `e2e/reports/`
  - `e2e/tests/reports/web/`
  - `e2e/tmp/`
- Don't patch dependencies (`pnpm patch`, `patchedDependencies`, editing `node_modules`). Work around the issue in our code, upgrade the dependency, or fix it upstream. Patch only as a last resort, and only with the user's approval.

## Product Goal

- Every panel must be good enough that people open Digitalis just for that one panel. Don't settle for "works"; aim for best-in-class.
- Panels never hardcode topic names. A sensible default (e.g. `/tf`, `/tf_static`, or auto-detecting by schema) is fine, but users must be able to change which topics a panel reads in its settings, and any behavior tied to a topic (e.g. "static") must be a per-topic setting, not a name check.
- For inspiration, look at how Foxglove does it and at [pymcap-cli](https://github.com/mrkbac/pymcap-cli) (recording inspection/stats ideas). Borrow ideas, not code or branding.

## Building a Panel

Declare everything once; the panel and its guide page (ⓘ button, panel guide) both read the declaration, so they can't drift. The Log panel (`packages/suite-base/src/panels/Log`) is the reference.

- **Settings:** a pure builder returning `DocumentedNodes` (`panels/shared/documentedSettings.ts`), used by the panel and by `docs.ts` with the default config. Every field needs `help`; `usePanelSettingsTreeUpdate` rejects trees without it.
- **Buttons:** `buttons.ts` with `PanelButton` declarations, title in `i18n/en/panelButtons.ts` and help in `i18n/en/panelButtonHelp.ts`; draw them with `PanelIconButton` (or `usePanelButtonTitle` for custom elements).
- **Keyboard and mouse:** `shortcuts.ts` with `KeyboardShortcut` declarations (keys and mouse gestures of one action together), registered in `panels/index.ts`. Bind key handling from them with `shortcutKeyHandlers` / `findShortcut`.
- **React Compiler:** the build and the tests compile everything in `panels/`. It keeps what a component rendered while the objects it read are the same, so never change such an object in place: set a new one. It can also hand back an earlier `useMemo` result, so never destroy one in an effect. Where that isn't possible, put `"use no memo";` and the reason at the top of the component.
- **`docs.ts`:** a one-sentence intro, schemas from the panel's constants, `buttons`, `settings`, `tasks` for what users come to do, an optional `demo` (synthetic data) whose tasks the guide plays step by step, and `sections` only for facts no declaration covers. Plot is the reference. Never name keys or gestures in prose.
- **Static docs:** `pnpm docs:build` (part of `web:build:prod`) pre-renders the guide (`PanelGuideSite`, the same React page) to `/docs/<panel>` and `/llms.txt`; the browser hydrates it, so the live demo and search work there too.

### Writing docs and help text

Readers scan. Write less.

- One idea per sentence, at most about 15 words.
- Say what it does for the user, not how it works inside.
- Use the exact label the UI shows, as **bold** in tasks. Paths and values in `code`.
- Task titles start with a verb ("Plot one value against another"). Steps are numbered, one action each.
- Show an example instead of explaining. Use short generic paths (`/odom.pose.pose.position.x`).
- Don't repeat what the UI or the generated settings rows already say.
- No filler ("simply", "easily", "allows you to", "in order to").

## Fork Workflow (mrkbac/digitalis)

- `licht` is the default branch, deployed to https://digitalis.marko.im. `develop` only mirrors upstream: never commit on it and never base new work on it.
- New work: branch from `origin/licht`, named `feature/…` or `bugfix/…`, in its own worktree so other work isn't touched.
- Every branch gets one PR into `licht`, ready for review (not draft): `gh pr create -R mrkbac/digitalis --base licht`. Title = what the change does as a conventional commit (e.g. `feat(ws): support playbackControl`), not the latest commit subject.
- Don't push features or fixes directly to `licht`. Tiny fork-only config tweaks (deploy config) may go direct.
- No upstream PRs or merges unless the user asks.
- Before merging: `pnpm typecheck` and `pnpm build:packages` (CI runs it; unlike `typecheck` it also checks test files), targeted Vitest tests, and `pnpm lint:ci --no-error-on-unmatched-pattern <changed files>` (the script pins the tsgolint backend: oxlint would otherwise pick tsrs-lint, which still reports false positives). Merge with `gh pr merge --merge` (merge commit) and delete the branch.
- Every pushed branch gets a Cloudflare Pages preview:
  - Address: `<branch>.lichtblick-2pl.pages.dev`.
  - `/` in the branch name becomes `-`, and the name is cut to 28 characters.
  - It logs in by itself while the browser is signed in at the organization server.
  - Its access is read-only.

### Parallel Sessions

Several agent sessions often run at once on one machine and share its RAM. `typecheck` and `build:packages` use tsrs with one project at a time (`--builders 1`, ~1 and ~1.2 GB peak, a few seconds each), and Vitest runs at most 4 workers (~2.5 GB instead of 6+ GB).

- Tests: targeted paths only (`pnpm exec vitest run <paths>`), never watch mode.
- E2E: leave it to CI (PRs run `@smoke`). Locally run only the spec you changed, with `--workers=1` (each Playwright worker is a browser, ~1 GB; the web smoke run peaks at ~7.6 GB with default workers).
- Leave no dev servers, watchers or background jobs running after your turn.

### CodeRabbit

CodeRabbit does about one review per hour across all PRs, so only risky PRs get one.

- Label a PR `coderabbit` if it touches sign-in, parsers or decoders, stored data (recordings, layouts), new math, server routes or releases. Other PRs merge without CodeRabbit.
- Adding the label starts the review. Later pushes don't.
- If the review was rate limited, comment `@coderabbitai review`. The oldest labeled PR without a review goes first. This comment works on any PR, labeled or not.
- The `CodeRabbit` check also passes when a review was skipped or rate limited. For a labeled PR, check that the review really ran before merging.
- Fix every finding or answer it with a reason, and resolve each thread before merging. Ask for a second review only after a big rewrite.

### Never Leak Private Data

This repo is public. Nothing public (PRs, issues, comments, commit messages, code, tests, fixtures, images/screenshots/thumbnails) may contain company or customer names, machine names, recording/file names, topic names or topic structures, message values or schemas from real data, internal hostnames, IP addresses, URLs, or internal tooling details. Use generic placeholders (`ws://localhost:8765`, `example.mcap`). Scan the diff and PR text before pushing or opening a PR.

Panel thumbnails (`thumbnail.svg`, 280x200) are drawn by `ci/panel-thumbnails.ts` (`pnpm panel-thumbnails`), which holds the shared design language: black background, text drawn as gray/colored bars, no readable topics or values, never a screenshot of real data. Add new panels there instead of hand-making an image.

## Reference Docs

- Main project guide: [README.md](README.md)
- Contributing and coding standards: [CONTRIBUTING.md](CONTRIBUTING.md)
- E2E testing details: [e2e/README.md](e2e/README.md)
- Package scripts and workspace configuration: [package.json](package.json)
- Package-specific notes:
  - [packages/suite-base/README.md](packages/suite-base/README.md)
  - [packages/suite-web/README.md](packages/suite-web/README.md)
  - [packages/suite/README.md](packages/suite/README.md)
