# Releasing Tasuke Desk

For maintainers. What a release publishes, the version policy and how installers verify it are in
[docs/16-versiones-y-publicacion.md](docs/16-versiones-y-publicacion.md) (Spanish).

A release is a `vX.Y.Z` tag on a commit of `main`. Pushing the tag runs
[`.github/workflows/release.yml`](.github/workflows/release.yml): the full CI, unless a run already passed on that same
commit, then both images (linux/amd64) and the Helm chart pushed to GHCR. The packages are **private** until the core
licence is decided (ADR-0029); never change their visibility as part of a release.

## One-time repository setup

- Protect `v*` tags with a tag ruleset (only maintainers may create them; no updates or deletions). A moved tag would
  republish different bytes under a version people already installed.
- Optional repository variables (Settings > Secrets and variables > Actions > Variables):
  - `COSIGN_KEYLESS_SIGNING=true` signs images and chart with keyless cosign. Each signature goes to the **public**
    Sigstore transparency log and reveals the repository name, workflow, tag and digests. Decide before enabling it
    while the repository is private.
  - `BUILD_ATTESTATIONS=true` adds GitHub artifact attestations (`gh attestation verify`). Private repositories keep
    them in GitHub's own Sigstore instance, but the plan must offer attestations for private repositories, or the
    step fails after the images were already pushed.

## Before tagging

1. `main` contains everything for the release and its last commit is green in CI, which runs on every push to `main`
   (`gh run list --workflow ci.yml --branch main --limit 1`). The release reuses that run: it only repeats the API
   compatibility check. A tag pushed while the run is still going waits for it, up to 30 minutes; if it does not pass
   (a newer push to `main` cancels it), the release runs every job itself.
   `pnpm check:openapi-compat` (needs Docker) runs the gate's `/v1` comparison locally in seconds and prints every
   finding, while GitHub cuts the job's annotations at 10. An accepted break is a product owner's decision (ADR-0016).
2. Pick the version (docs/16): patch for fixes, minor for compatible features (data migrations included), major for
   anything that needs action from installers. While in `0.x`, a minor may break; say so in the notes.
3. Optional dry run: Actions > Release > Run workflow on `main` with `dry-run` checked. It runs CI and builds both
   images for both platforms and packages the chart as `0.0.0-dryrun.<sha>`, without pushing or signing anything.
4. Draft the release notes (below).

## Tag and publish

```bash
git switch main && git pull --ff-only
git tag -a v1.4.2 -m "Tasuke Desk 1.4.2"
git push origin v1.4.2
```

Use `vX.Y.Z-rc.N` for a release candidate: it publishes only its own tag (never `X.Y`, `X` or `latest`).

## Verify the run

1. The Release run is green: `prepare`, `checked`, `ci`, `images (api)`, `images (panel)`, `widget`, `chart`. Most jobs
   of `ci` show as skipped when `checked` found a run to reuse; its log links to it.
2. The run summary lists each image digest and the chart digest. Check the tags exist and point to one index with
   both platforms:

   ```bash
   docker buildx imagetools inspect ghcr.io/scabezas632/tasuke-api:1.4.2
   docker buildx imagetools inspect ghcr.io/scabezas632/tasuke-panel:1.4.2
   helm show chart oci://ghcr.io/scabezas632/charts/tasuke-desk --version 1.4.2   # version and appVersion 1.4.2
   ```

3. If signing or attestations are enabled, run the `cosign verify` and `gh attestation verify` commands of docs/16
   against the published digests.
4. Smoke test: install the version on a staging Compose kit (`TASUKE_VERSION=1.4.2`) or cluster and follow the
   verification list of docs/13 §8.

A failed run publishes nothing after the step that failed; fix the cause on `main`, then either tag a new patch
version or, if nothing was pushed yet, re-run the workflow by hand on the same tag with `dry-run` unchecked. Never
move or reuse a tag that already published images.

## Release notes

Create a GitHub release for the tag (`gh release create v1.4.2 --notes-file notes.md`, or the web UI), then attach the
files of the widget and of the academy (ADR-0113, ADR-0170): the run uploads the six of them as the artifact
`tasuke-widget-<version>` and its summary prints the two commands,
`gh run download <run id> -n tasuke-widget-1.4.2 -D tasuke-widget-1.4.2` and `gh release upload v1.4.2 …` with
`tasuke-widget.js`, `tasuke-academy.js` and, for each, its `.sha384` and its `.map`. Each `.sha384` holds the `integrity`
value for pinning the versioned URL of its file. The notes have:

- **Summary** of user-visible changes, grouped by area.
- **Upgrade notes**: new or changed variables in `api.env`, `panel.env`, `.env` and the chart values; manual steps,
  if any (and that versions with manual steps must not be skipped).
- **Deploy strategy**: whether the version needs a Recreate deploy instead of a rolling one, because the previous version
  cannot run next to its data, events or scheduled tasks. Say it under "Cambios que rompen" in
  [docs/17](docs/17-notas-de-version.md), with the steps. The chart's Job migrates in `pre-upgrade` while the old pods
  still serve, so Recreate alone leaves a window: scale the API to 0 first (docs/15 "Actualizar"). 0.6.0 needs this.
- **Data migrations**: the ids the version adds and what they change, how long they may take on a large database,
  whether the previous version can still read the migrated data (only then may installers use
  `MIGRATIONS_ALLOW_DOWNGRADE=true`), and the reminder to back up first (docs/14, docs/15 "Actualizar").
- **Breaking changes** (major versions, or any `0.x` minor that breaks): what breaks and what to do.
- **Artifacts**: the image and chart digests from the run summary.
