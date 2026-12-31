# Working on Transfer

Use the official split Paseo plugin SDK: `index.server.ts` registers handlers, `index.client.tsx` registers the native surface, `shared/` contains runtime-neutral contracts. Never introduce a local SDK declaration shim.

Connected hosts reuse the authenticated per-installation RPC federation adapted from Transcript Search. `client/federation.ts` keys capabilities by server ID and reacquires them for each request; never fall back by name or to the current host. `server/connected.ts` validates the requested server ID, runs slow operations as polled tasks, and spools bounded checksummed chunks in private temporary directories. Keep the app open during connected transfers; closing a popup is safe. Home directories, system roots, and home ancestors must be rejected before recursive scanning.

`server/worker.ts` runs both locally and over SSH. `scripts/build.mjs` generates the committed `shared/worker-source.ts`. Run `npm run prepare` after any worker change and include the generated file in the commit. This keeps Git installs independent of npm preparation.

Use Paseo CLI/API operations to create workspaces, import agents, and archive sources. Never read or write Paseo's own agent or workspace records: Paseo 0.23 keeps them in a database. `server/daemon-agents.ts` asks the daemon with the client shipped in the host's Paseo CLI. Finding no agents, or fewer than `paseo ls -a` lists, is an error wherever conversations could be lost. Provider credentials and MCP configuration do not transfer. Child CLI calls scrub originating agent scope, daemon password, and Codex thread IDs.

Transfer works the same without other plugins. `server/follow-up.ts` asks this host's Follow-up through `server/plugin-call.ts` (one local daemon connection; answers `ok`, `absent` or `unknown` in Paseo's own words, the plugin kit's `call-plugin` outcomes). With Follow-up on neither host a connected transfer makes no Follow-up call in its run and shows no Follow-up row; a Follow-up step never fails a transfer; "couldn't ask" is never "nothing to carry" (`tests/follow-up.test.ts`).

A stopped transfer goes to Follow-up's Needs you (`follow.attention-set`) through `server/attention.ts` (kit `call-plugin` vendored in `server/call-plugin/`, never edited) and `client/attention.ts`. Only an `ok` answer is `taken`, and only then does the header button skip its "stopped" toast; the red cross, the popup and the Transfer screen never change. `absent` (Follow-up missing or too old), `unknown` (timeout, no connection, an error), a lost run and an older Transfer server without `transfer.attention` all keep the toast. Seeing the run takes it back. Nothing is sent before the first stopped transfer; the set is resent at half its 30-minute TTL only while it holds a run (`tests/attention.test.ts`).

The header popup gets no host padding or scrolling on Paseo 0.20+ (getpaseo/paseo#12088). `client/canvas.ts` reads that once from the kit's `popover-canvas` (vendored at `client/popover-canvas`, never edited). On a phone the sheet draws in the canvas: on 0.20+ it pads 12px and scrolls, and before 0.20 it passes the body through to the host's own padding. On desktop the popup already scrolls its body and pins its actions (`Frame`, sized to the host's 440px box), so it only adds the old host's 12px padding (`inset`) on 0.20+, without a second scroller.

A transfer must use a new destination. Preserve staged/unstaged changes and verify files, Git HEAD/index, native transcripts, imports, and registration. Archive a source only after verification and a fresh source checksum. Never remove a source yourself. Preserve a registered partial target after failure.

Run `npm run verify`. For provider or import changes, run `npm run test:live` with authenticated provider CLIs; use isolated homes, clean them afterward, and never print credentials. The SSH fixture uses a temporary loopback server and pins its host key. `scripts/ui-preview.tsx` renders the actual component with fixture RPC responses.

Use host theme tokens and cross-platform React Native controls. Test desktop and compact layouts. Reload only this plugin (`paseo plugin reload transfer`); restarting the main daemon kills active agents.

## Automated npm releases

- The public install command is `paseo plugin install paseo-transfer`. Keep it in the README and keep Other plugins as its final section.
- Release permission (Tom, 2026-12-08: "Please don't release minor version before me approving the release notes in an rc" / "patch versions are fine, I trust you"). Features and fixes ship as betas (`X.Y.Z-beta.N`, npm `beta` tag) by default; betas need no ask. A minor or major stable (`X.Y.0`, npm `latest`) ships only after an rc (`X.Y.0-rc.N`) carried its final curated notes, was installed, and Tom approved those notes: cut the rc, install it, tell him, and wait. His OK naming the version is not enough on its own; never infer it from a plan. A patch (fixes only) needs no per-version ask: beta first, then tell Tom it shipped. A hotfix is a patch too and needs no ask either (Tom, 2026-12-05: "If it's not that hard I give you perms to release a patch by yourself"); it may skip its own beta when the fixed code already ran live in a beta. Tell Tom after it ships. For this directory-installed plugin, installing merged main on Tom's VM counts as a beta.
- Prereleases publish with `--tag beta`, and the workflow verifies after publishing that a prerelease is never `latest` (see Release notes and channels).
- Update package.json and package-lock.json together for a release. Tag the exact clean main commit as vX.Y.Z and push the tag.
- .github/workflows/publish-npm.yml validates the tag, runs verification and package inspection, and publishes with npm Trusted Publishing through GitHub OIDC. Do not publish manually.
- Keep npm publisher permissions scoped to tomgrin10/paseo-transfer and publish-npm.yml. No long-lived npm token is needed in GitHub.
- Wait for the workflow and registry integrity check before updating an installed copy; the workflow creates the GitHub release. Test the bare package-name installer in an isolated Paseo home; never restart the user's daemon.

**After every stable, update the plugin's listing.** As soon as npm's `latest` shows the new stable (never a beta or an rc), open a PR on [getpaseo/plugins](https://github.com/getpaseo/plugins) titled `Bump tomgrin10/transfer to X.Y.Z`. Don't wait for the registry's bump bot. In `plugins/tomgrin10/transfer.json`, repin the artifact (version, `resolved` and `integrity` from npm), set `repository.commit` to the commit `vX.Y.Z` points to and `reviewedAt` to now. Replace the previous release's review evidence: rewrite every `passed` entry that names the old version (the `integrity` summary at least) for the new tarball, and point `review.reviewUrl` at the new PR once it is open (a second commit on the same branch). Then compare the old and new npm tarballs and update the `review` block to match what the new version does: a `changes` entry, plus every capability, note or dependency entry the release widens ([REVIEW.md](https://github.com/getpaseo/plugins/blob/main/REVIEW.md)). Never understate it. Run `npm run validate -- --changed --online` there, open the PR, and never merge it or nudge the maintainers. If the icon, name, description or screenshots changed, check that https://paseo.sh/plugins/tomgrin10/transfer shows the new ones too.

## Release notes and channels

Publishing runs paseo-plugin-kit's reusable workflow (`.github/workflows/publish-npm.yml` calls `tomgrin10/paseo-plugin-kit/.github/workflows/publish-npm.yml@vX`). It uses the `paseo-kit` bin from the `paseo-plugin-kit` devDependency. Bump the workflow tag and the devDependency together.

**With the next release:** move only the version in `uses:` of `.github/workflows/publish-npm.yml` to `v0.5.1-beta.10` (it brings its own release tools; leave the devDependency). Older versions put the npm name instead of the plugin id in the release page's update command. Then delete this line.

- **Channels.** A version with a prerelease part (`X.Y.Z-beta.N`, `-rc.N`) publishes to npm's `beta` dist-tag and is a GitHub prerelease. A stable version publishes to `latest`. After publishing, on the retry path too, `paseo-kit check-dist-tag` fails the run if the dist-tag is wrong or a prerelease is `latest`.
- **Betas** get generated notes: the titles of the PRs merged since the previous tag, grouped `feat` → New, `fix` → Fixed, anything else user-visible → Improved. `docs`, `chore`, `ci`, `test`, `refactor` and `build` PRs, bots and merge lines are dropped. So write PR titles as a sentence a user can read.
- **Stable and rc** need curated notes: add `release-notes/<version>.md` (an rc uses its final version's file) before tagging. Start with one summary sentence, then `### New`, `### Improved` and `### Fixed` with plain-words bullets, omitting empty groups. `paseo-kit release-notes --check <tag>` fails such a tag before anything is published.
- The workflow creates the GitHub release, or updates an existing one, with that body. Preview it with `npx paseo-kit release-notes <tag>`.

## Public repo: no real identifiers

This repository is public, and so is everything built from it: npm packages, release files, PR and issue text. A name that lands in a commit stays in git history and in every published package, and removing it later takes a history rewrite, npm unpublishes and GitHub Support. Keep real-world identifiers out of everything you write here.

- **Never write** the developer's employer or its domain, GitHub org or repo names, Slack or Linear workspace URLs, cloud project, service, registry or deploy-label names, customer names, colleagues' GitHub logins, work email addresses, real machine hostnames, or absolute home paths. This covers code, defaults, tests, fixtures, docs, screenshots, commit messages, PR titles and descriptions, review replies and issues.
- **Use fictional stand-ins:** org `example`, repo `example/app`, project `acme`, host `dev-box`, email `alice@example.com`, path `/home/user`. Ticket keys such as `ABC-123` and first names on their own are fine.
- **Machine-specific values live on the machine.** Which services to watch, who reviews, local paths: read them from local settings. Never ship them as defaults in the code.
- **Output from real data stays local.** Logs, sample results and screenshots from a run on the developer's real setup don't go into a commit or PR as-is. Describe them, or swap every real value for a fictional one first.
- **Commit only source.** Never commit symlinks, `node_modules`, or anything that points into the local machine. Before every commit, read `git diff --cached` for absolute paths and real names.
- **Found one already in the repo?** Fix it in a commit whose message doesn't quote the value (for example "replace a real name with a fictional one"), and tell the developer so they can decide whether history and npm need cleaning too.

- Local source pickers use the host's `useWorkspaces` state when screens provide it, with SDK cache updates for names and directories. Remote sources and older screens keep their RPC path. Header buttons own a workspace observation and poll only if that observation is unavailable. Release observations and local listeners on unload.

- Client bundles never open a full directory listing on mount when host client state can answer: read `useWorkspaces` / `useWorkspace` / `useAgents` / `useAgent` inside the component that shows the data, fetch a missing field lazily for one entity, and open a full listing only while the UI that needs it is shown. Header buttons are the one exception while the plugin SDK gives `contribute()` no host state: they list once on open (`client/workspaces.ts`), skip the snapshot the SDK replays to a new observer, and apply each `workspace_update` (upsert, remove) directly. They list again only after a reconnect snapshot or an update they can't read (`tests/workspaces.test.ts`).

- Display settings use the kit subscription feed, with a one-minute read only while unavailable. Release the feed on unload. Vendored settings-feed modules must match the pinned kit; edit the kit first.

## Screenshots

Screenshots live in one place, so nobody has to hunt for them and nothing stray ships in the package.

- **README and listing images** (cover, plugin page media, release-note images): `docs/media/`, shipped in the package.
- **Every other screenshot** (PR evidence, before/after pairs, review renders): `docs/screenshots/<topic>/`, not in
  package.json `files`. Never `docs/pr/`, `docs/evidence/`, `.github/pr-media/` or a new folder per feature.
- Both use synthetic data only (see above).
