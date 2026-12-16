"use strict"

const fs = require("fs")

/**
 * Branch name to record in install-stamp.json for a CI build.
 *
 * `GITHUB_REF_NAME` is the *tag* name on a tag build (`desktop-v0.15.4`).
 * The first-launch installer clones `--depth 1 --branch <that>`, which makes
 * the checkout single-branch on a tag: no `origin/main`, so the app can never
 * see an update and `hermes update` has nothing to switch to. A tag build is
 * stamped with the repository's default branch instead; the exact commit is
 * pinned separately by the stamp's `commit`.
 */
function ciBranch(env = process.env, readText = p => fs.readFileSync(p, "utf8")) {
  if (env.GITHUB_REF_TYPE !== "tag") {
    return env.GITHUB_REF_NAME || env.GITHUB_HEAD_REF || null
  }

  try {
    const defaultBranch = JSON.parse(readText(env.GITHUB_EVENT_PATH)).repository?.default_branch

    if (typeof defaultBranch === "string" && defaultBranch.trim()) return defaultBranch.trim()
  } catch {
    // No event payload (local run with fake CI env): fall through.
  }

  return "main"
}

module.exports = { ciBranch }
