# Contributing to LightBird

## Getting Started

```bash
pnpm install
pnpm turbo build
pnpm turbo test
```

## Project Structure

```
packages/lightbird/   — @lightbird/core (framework-agnostic engine)
packages/ui/          — @lightbird/player-react (React components)
apps/web/             — lightbird.app
examples/             — runnable examples that are not published
```

## Commit Messages

This project uses **Conventional Commits** and **semantic-release**. The final squash commit title and any breaking-change footer determine the version bump.

### PR title format

```
<type>: <description>
```

### Types

| Type | Triggers npm release? | Example |
|------|----------------------|---------|
| `feat:` | Yes (minor bump) | `feat: add chapter navigation UI` |
| `fix:` | Yes (patch bump) | `fix: subtitle offset not persisted` |
| `perf:` | Yes (patch bump) | `perf: lazy-load FFmpeg worker` |
| `feat!:` or `fix!:` | Yes (major bump) | `fix(player)!: remove legacy player API` |
| `BREAKING CHANGE:` footer | Yes (major bump) | `BREAKING CHANGE: migrate to the new player API` |
| `docs:` | No | `docs: update installation guide` |
| `chore:` | No | `chore: update dependencies` |
| `refactor:` | No | `refactor: simplify MKV remuxing` |
| `test:` | No | `test: add playlist edge cases` |
| `ci:` | No | `ci: fix publish workflow` |
| `style:` | No | `style: align control bar icons` |

### Important

- Use `feat:`, `fix:`, and `perf:` for changes to the published npm packages (`@lightbird/core`, `@lightbird/player-react`, or `@lightbird/player`).
- Changes only to the web app (docs page, landing page) should use `docs:` or `chore:`
- Put `!` before the colon in a breaking PR title, after the scope if present. Use a `BREAKING CHANGE:` footer in the final squash commit to explain what changed and how to migrate. Either marker triggers a major bump.

## Stability & Versioning

Starting with 1.0, the public exports and documented integration points of all
three packages follow [Semantic Versioning](https://semver.org/). Move
incompatible changes to stable APIs to a major release. APIs marked
`@experimental` may change or be removed in a minor release.
See the [public API inventory](./docs/public-api.md) for the supported entry points.

LightBird releases all three packages together from `release`. The highest bump
requested by commits since the last release tag sets one shared version for all
three packages. Commit scopes describe what changed and do not select packages.
The release workflow updates the package manifests and creates one shared
`vX.Y.Z` tag per release.

The `@lightbird/ui` to `@lightbird/player-react` rename shipped in `0.11.0`
during the 0.x series. The renamed package reached `1.0.0` with the other two
packages. Renaming a published package or removing a stable import path after
1.0 requires a major release across the workspace.

From a clean `release` checkout with GitHub push access, run
`pnpm exec semantic-release --dry-run --no-ci` to preview the next version and release notes.

## Development Workflow

1. Fork and clone the repo
2. Create a branch: `git checkout -b my-feature`
3. Make your changes
4. Add or update tests
5. Run `pnpm turbo test` and ensure all tests pass
6. Push and open a PR with a conventional commit title

## Testing

```bash
pnpm turbo test                              # all tests
pnpm test --filter @lightbird/core           # core only
pnpm test --filter @lightbird/player-react             # UI only
cd packages/lightbird && pnpm jest --watch   # watch mode
```

New features require new tests:
- Core library → `packages/lightbird/__tests__/`
- React hooks → `packages/lightbird/__tests__/react/`
- UI components → `packages/ui/__tests__/`

## What happens when your PR is merged

- CI runs tests on every push and PR
- When merged to `release`, semantic-release analyzes the commit message
- If the commits qualify for a release, the workflow publishes all three packages at the shared version
- A GitHub release is created with auto-generated changelog

## License

MIT
