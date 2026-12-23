# Releasing Athena

This document defines Athena's Semantic Versioning policy, canonical version sources, historical annotated tag plan, and repeatable release process.

---

## 1. Semantic Versioning Policy

Athena follows [Semantic Versioning (`MAJOR.MINOR.PATCH`)](https://semver.org/spec/v2.0.0.html):

- **MAJOR (`X.0.0`):** Incompatible API contracts, auth/database architecture shifts, or breaking schema semantics.
- **MINOR (`2.X.0`):** Backward-compatible features and significant product enhancements.
- **PATCH (`2.1.X`):** Backward-compatible bug fixes, accuracy/security fixes, and maintenance.

Git release tags use the exact format **`vMAJOR.MINOR.PATCH`** and must always be **annotated** tags (`git tag -a`), never lightweight tags.

---

## 2. Canonical Version Sources of Truth

Athena has no root `package.json`. Keep these fields synchronized for every release:

| File | Role | Current Version |
| :--- | :--- | :--- |
| `frontend/package.json` | Web & Electron app version (read by `electron-builder`) | `"2.1.1"` |
| `frontend/package-lock.json` | Lockfile root & `""` package version mirror | `"2.1.1"` |
| `backend/package.json` | Express API manifest version | `"2.1.1"` |
| `backend/package-lock.json` | Lockfile root & `""` package version mirror | `"2.1.1"` |
| `frontend/src/config/branding.js` | UI version badge fallback (`VITE_APP_VERSION` overrides) | `"v2.1.1"` |

Never run bare `npm version` (use `--no-git-tag-version` if using npm) so no unintended auto-tags or partial commits are created.

---

## 3. Historical Annotated Tag Plan (NOT YET EXECUTED)

All entries below are **reconstructed historical milestones** mapped from Git history — see [docs/releases/VERSION_HISTORY.md](releases/VERSION_HISTORY.md).

| Tag | Commit SHA | Release Date | Classification |
| :--- | :--- | :--- | :--- |
| `v0.1.0` | `79f36878cdf048bfe64f256cdfe1fa3afffcf360` | `2025-11-02` | Reconstructed historical milestone |
| `v0.2.0` | `3477e2bd49fa969faf2889c50fbd447eef7979ec` | `2026-02-13` | Reconstructed historical milestone |
| `v0.3.0` | `ea717d635fc4de4efbe39e42399409c3ccb1754f` | `2026-04-04` | Reconstructed historical milestone |
| `v0.4.0` | `18fc6f4852ab416e8b5f0204f837475e73d295b2` | `2026-07-29` | Reconstructed historical milestone |
| `v0.4.1` | `52df16b0428004caec3ac3019a21cd42d2845dcf` | `2026-09-27` | Reconstructed historical milestone |
| `v0.5.0` | `6fcd408aa2a84a8df52dc9ab84fc867d57abe655` | `2026-10-05` | Reconstructed historical milestone |
| `v1.0.0` | `455b6165d32c546b1c6e683a40ddfbabd9679d00` | `2026-10-13` | Reconstructed historical milestone |
| `v1.1.0` | `5f5b98f6ab90a8fa1ee269bc6f02de5d18e9f15c` | `2026-10-18` | Reconstructed historical milestone |
| `v2.0.0` | `dcf0b25916f62e77b75c6053659cc87b8db448c0` | `2026-12-16` | Reconstructed historical milestone |
| `v2.1.0` | `6f7fac06c4030464f67d5896e20364125a432d39` | `2026-12-21` | Reconstructed historical milestone |
| `v2.1.1` | `18864599386174a751aac2583793afb0542f83e7` *(merge `dev` → `main` first)* | `2026-12-21` | Reconstructed historical milestone *(pending release)* |

### Exact Annotated Tag Creation Commands (Review Before Running)

```bash
# Historical reconstructed milestones on main (v0.1.0 .. v2.1.0)
git tag -a v0.1.0 79f36878cdf048bfe64f256cdfe1fa3afffcf360 -m "Athena v0.1.0 (reconstructed milestone: initial MVP foundation)"
git tag -a v0.2.0 3477e2bd49fa969faf2889c50fbd447eef7979ec -m "Athena v0.2.0 (reconstructed milestone: streaks, quotes & today insights)"
git tag -a v0.3.0 ea717d635fc4de4efbe39e42399409c3ccb1754f -m "Athena v0.3.0 (reconstructed milestone: session FSM, Planner, Notes & Goals)"
git tag -a v0.4.0 18fc6f4852ab416e8b5f0204f837475e73d295b2 -m "Athena v0.4.0 (reconstructed milestone: Electron desktop, multi-account & multi-task sessions)"
git tag -a v0.4.1 52df16b0428004caec3ac3019a21cd42d2845dcf -m "Athena v0.4.1 (reconstructed milestone: env validation, Brevo email & backend hardening)"
git tag -a v0.5.0 6fcd408aa2a84a8df52dc9ab84fc867d57abe655 -m "Athena v0.5.0 (reconstructed milestone: FE/BE reorganization & scheduling overhaul)"
git tag -a v1.0.0 455b6165d32c546b1c6e683a40ddfbabd9679d00 -m "Athena v1.0.0 (reconstructed milestone: Express 5, PostgreSQL, Drizzle & adaptive engines)"
git tag -a v1.1.0 5f5b98f6ab90a8fa1ee269bc6f02de5d18e9f15c -m "Athena v1.1.0 (reconstructed milestone: recurring routines & History V2)"
git tag -a v2.0.0 dcf0b25916f62e77b75c6053659cc87b8db448c0 -m "Athena v2.0.0 (reconstructed milestone: opaque Redis auth, hierarchy, advisories & perf)"
git tag -a v2.1.0 6f7fac06c4030464f67d5896e20364125a432d39 -m "Athena v2.1.0 (reconstructed milestone: Custom Workspace sync, clock themes, presence & M0-A)"

# Current release tag (ONLY after merging dev -> main, committing release files, and passing full DB/Redis tests)
git tag -a v2.1.1 <FINAL_MAIN_RELEASE_COMMIT_SHA> -m "Athena v2.1.1 (data accuracy, timezone fallback & ownership hardening)"
```

Verify tags locally before pushing:
```bash
git tag -n1
git show --no-patch v2.1.0
```

Push tags only after review:
```bash
git push origin v0.1.0 v0.2.0 v0.3.0 v0.4.0 v0.4.1 v0.5.0 v1.0.0 v1.1.0 v2.0.0 v2.1.0 v2.1.1
```

---

## 4. Repeatable Future Release Procedure

1. **Verify release branch:** Ensure `main` includes the approved changes from `dev` (`git rev-list --left-right --count main...dev`).
2. **Verify clean working tree:** `git status --short --branch` must be clean.
3. **Run full verification (with Docker Postgres & Redis running):**
   ```bash
   docker compose up -d
   cd backend
   find config controllers db infrastructure middlewares repositories routes services utils -name "*.js" | xargs -r node --check
   npm run db:check
   npm test
   cd ../frontend
   npm run lint
   npm test -- --run
   npm run build
   ```
4. **Update version metadata:** Bump `frontend/package.json`, `frontend/package-lock.json`, `backend/package.json`, `backend/package-lock.json`, and `frontend/src/config/branding.js` (e.g., via `npm version X.Y.Z --no-git-tag-version` in each package dir + updating `branding.js`).
5. **Update `CHANGELOG.md` and create `docs/releases/vX.Y.Z.md`.**
6. **Commit release changes:** `git commit -m "chore(release): prepare vX.Y.Z"`.
7. **Create annotated tag:** `git tag -a vX.Y.Z -m "Athena vX.Y.Z"`.
8. **Verify tag target:** `git show --no-patch vX.Y.Z`.
9. **Push branch & tag:** `git push origin main && git push origin vX.Y.Z`.
10. **Publish GitHub Release:**
    ```bash
    gh release create vX.Y.Z \
      --title "Athena vX.Y.Z" \
      --notes-file docs/releases/vX.Y.Z.md \
      --verify-tag
    ```

---

## 5. Rollback & Recovery Policy

- **Never delete, force-push, or move an already-published tag.**
- Ship forward fixes (or `git revert <sha>`) as a new patch release `vX.Y.(Z+1)`.
- Drizzle migrations in `backend/db/migrations/` are forward-only; never edit applied migration SQL files.
