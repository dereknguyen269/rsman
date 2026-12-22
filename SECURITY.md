# Security policy

## Supported versions

Security fixes target the latest stable release and the main development branch. Please update to the newest release before reporting an issue.

## Report a vulnerability privately

Use GitHub's [private vulnerability reporting page](https://github.com/dereknguyen269/rsman/security/advisories/new) if enabled. If it is unavailable, contact the maintainer privately through the contact information on [their GitHub profile](https://github.com/dereknguyen269). Do not post secrets, private API URLs, credentials, real response bodies or exploit details in public issues.

Include the affected version/platform, expected versus observed behavior, a minimal reproduction using synthetic data, and the impact. Please allow time for investigation and coordination before public disclosure. There is no guaranteed response SLA or bounty.

## Storage and trust boundaries

- Environment values are encrypted in `.pmlite/local.json` using AES-256-GCM with a random 96-bit nonce per write and a PBKDF2-HMAC-SHA-256 derived key (600,000 iterations; random 128-bit salt). The passphrase and key are not saved. Use a strong, unique passphrase; there is no recovery mechanism. Environments are unlocked for the app session.
- A legacy plaintext environment file is migrated only after the user supplies a new passphrase and encrypted persistence succeeds. Cancellation leaves the original file unchanged and the environment inaccessible in the desktop session. Rotate credentials if the old file, backup, or Git history may have been exposed. Atomic replacement cannot reliably erase old filesystem blocks or backups.
- Saved collection templates are **not encrypted**. Use environment references instead of inline credentials. Recognized sensitive fields are redacted when a request is newly saved or imported; existing collection files/history are not retroactively scrubbed. Review raw bodies, scripts, URLs, names, and custom fields before committing or sharing.
- Drafts exclude response data, file bytes, raw bodies and script source. Recognized secrets and sensitive field names are redacted. Safe exports mask recognized credentials, but no automatic redactor can detect all arbitrary secrets. Saving a binary response is the exception: it writes the original, unredacted bytes, and only after an explicit confirmation. Review output before sharing.
- API responses and resolved credentials remain readable in process memory while the app is running. The vault does not protect against compromised OS accounts, malware, WebView vulnerabilities or an unlocked session. Use only trusted workspaces and scripts.
- File uploads are selected by the user, limited to 16 MiB including multipart overhead and held in memory rather than copied to workspace files. The existing request cap also includes headers and URL. File selection must be repeated after reopening a saved template.
- k6 executes the generated script with the selected environment values; the temporary script is removed when the process finishes normally. A crash may leave temporary files. Use dedicated test credentials and only load-test authorized targets.
- The CLI can unlock the vault with `RSMAN_VAULT_PASSWORD`; inject it through your CI secret manager, never into the repository. Prefer a temporary CI environment file or short-lived credentials. Existing plaintext CLI environments are supported for migration, not recommended for new use.
- The HTTP client verifies TLS and does not automatically follow redirects.
