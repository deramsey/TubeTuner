# Release checklist (Codex content + PM final)

## Branch protection for `main`

Apply these recommendations in GitHub **Settings → Branches → Branch protection rules**:

- Require a pull request before merging.
- Require at least 1 approving review.
- Require branches to be up to date before merging.
- Require status checks to pass before merging: `validate`.
- Require conversation resolution before merging.
- Include administrators.
- Do not allow force pushes.
- Do not allow deletions.
- Restrict pushes to the PM/integrator account.

Only the PM may merge to `main`. A merge triggers the configured Cloudflare Workers production build.
