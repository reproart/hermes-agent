/**
 * Pure helpers for choosing a remote URL during passive update checks.
 *
 * A public install can end up with `origin=git@github.com:NousResearch/hermes-agent.git`.
 * If the user's GitHub SSH key is FIDO2/passkey-backed, a background `git fetch
 * origin` triggers an unexplained hardware-touch prompt. For passive checks
 * against the official repo we substitute the public HTTPS `ls-remote` path,
 * which needs no auth and cannot prompt. Active update/apply flows are left
 * unchanged.
 *
 * Extracted from main.cjs so the security-critical remote detection is unit
 * testable without booting Electron (main.cjs requires('electron') at load).
 */

const OFFICIAL_REPO_HTTPS_URL = 'https://github.com/NousResearch/hermes-agent.git'
const OFFICIAL_REPO_CANONICAL = 'github.com/nousresearch/hermes-agent'

// Normalize common GitHub remote URL forms to `host/owner/repo` (lowercased,
// no trailing slash, no .git suffix) so SSH and HTTPS forms of the same repo
// compare equal.
function canonicalGitHubRemote(url) {
  if (!url) return ''
  let value = String(url).trim()
  if (value.startsWith('git@github.com:')) {
    value = `github.com/${value.slice('git@github.com:'.length)}`
  } else if (value.startsWith('ssh://git@github.com/')) {
    value = `github.com/${value.slice('ssh://git@github.com/'.length)}`
  } else {
    try {
      const parsed = new URL(value)
      if (parsed.hostname && parsed.pathname) value = `${parsed.hostname}${parsed.pathname}`
    } catch {
      // Leave non-URL forms unchanged.
    }
  }
  value = value.trim().replace(/\/+$/, '')
  if (value.endsWith('.git')) value = value.slice(0, -4)
  return value.toLowerCase()
}

function isSshRemote(url) {
  const value = String(url || '').trim().toLowerCase()
  return value.startsWith('git@') || value.startsWith('ssh://')
}

function isOfficialSshRemote(url) {
  return isSshRemote(url) && canonicalGitHubRemote(url) === OFFICIAL_REPO_CANONICAL
}

// Fetch refspec that (re)creates the remote-tracking ref for `branch`.
//
// A bare `git fetch origin <branch>` only updates `origin/<branch>` when the
// remote's configured fetch refspec covers it. Checkouts made by pinning a
// commit (the desktop installer does this) have no such refspec, so the fetch
// "succeeds" and `origin/<branch>` never exists. Spelling the refspec out makes
// the check independent of how the checkout was cloned.
function trackingRefspec(branch) {
  return `+refs/heads/${branch}:refs/remotes/origin/${branch}`
}

const COMMIT_SHA_RE = /^[0-9a-f]{40}$/i

function isCommitSha(value) {
  return COMMIT_SHA_RE.test(String(value || '').trim())
}

module.exports = {
  trackingRefspec,
  isCommitSha,
  OFFICIAL_REPO_HTTPS_URL,
  OFFICIAL_REPO_CANONICAL,
  canonicalGitHubRemote,
  isSshRemote,
  isOfficialSshRemote
}
