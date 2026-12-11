import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { SKILL_FILES, bundledSkillRoot } from "../src/index.js"

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "codex-thread.js")
const USAGE = "Usage: codex-thread install --skills agents|claude|codex"

function temporaryDirectory(t) {
  const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "codex-thread-test-"))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  return directory
}

// Build the environment from scratch so a real CODEX_HOME or CLAUDE_CONFIG_DIR never leaks in
function runCli(home, args, env = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    env: { PATH: process.env.PATH, HOME: home, ...env },
    encoding: "utf8",
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

function installJson(home, target, env) {
  const result = runCli(home, ["install", "--skills", target, "--format", "json"], env)
  assert.equal(result.stderr, "")
  assert.equal(result.status, 0)
  return JSON.parse(result.stdout)
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
}

function writeStaleSkill(directory) {
  writeFile(path.join(directory, "SKILL.md"), "stale copy\n")
  writeFile(path.join(directory, "user-edited.md"), "stale extra\n")
}

function assertBundledCopy(directory) {
  assert.equal(fs.lstatSync(directory).isDirectory(), true, directory)
  const files = fs.readdirSync(directory, { recursive: true })
    .filter((relativePath) => fs.statSync(path.join(directory, relativePath)).isFile())
    .sort()
  assert.deepEqual(files, [...SKILL_FILES].sort())
  for (const relativePath of SKILL_FILES) {
    assert.equal(
      fs.readFileSync(path.join(directory, relativePath), "utf8"),
      fs.readFileSync(path.join(bundledSkillRoot(), relativePath), "utf8"),
    )
  }
}

function assertLink(linkPath, target) {
  assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true, linkPath)
  assert.equal(fs.readlinkSync(linkPath), target)
}

function assertMissing(entry) {
  assert.throws(() => fs.lstatSync(entry), { code: "ENOENT" }, entry)
}

// Entries that share the skills folders but never belong to this installer
function addUnrelatedEntries({ home, claudeHome, codexHome }) {
  const files = {
    [path.join(home, ".agents", "skills", "other-skill", "SKILL.md")]: "other agents skill\n",
    [path.join(claudeHome, "skills", "synced", "SKILL.md")]: "synced\n",
    [path.join(claudeHome, "skills", ".trash", "codex-thread", "SKILL.md")]: "trashed copy\n",
    [path.join(claudeHome, "skills", "other-skill", "SKILL.md")]: "other claude skill\n",
    [path.join(codexHome, "skills", ".system", "SKILL.md")]: "system\n",
    [path.join(codexHome, "skills", "other-skill", "SKILL.md")]: "other codex skill\n",
  }
  for (const [filePath, content] of Object.entries(files)) writeFile(filePath, content)
  return () => {
    for (const [filePath, content] of Object.entries(files)) {
      assert.equal(fs.readFileSync(filePath, "utf8"), content, filePath)
    }
  }
}

function layout(home, { claudeHome = path.join(home, ".claude"), codexHome = path.join(home, ".codex") } = {}) {
  return {
    home,
    claudeHome,
    codexHome,
    agentsCopy: path.join(home, ".agents", "skills", "codex-thread"),
    claudeCopy: path.join(claudeHome, "skills", "codex-thread"),
    codexCopy: path.join(codexHome, "skills", "codex-thread"),
  }
}

test("agents installs one shared copy, links Claude Code to it, and removes the legacy Codex copy", (t) => {
  const paths = layout(temporaryDirectory(t))
  const assertUnrelatedKept = addUnrelatedEntries(paths)
  writeStaleSkill(paths.codexCopy)

  const result = installJson(paths.home, "agents")

  assert.deepEqual(result, {
    schemaVersion: "codex-thread.skill-install.v2",
    skill: "codex-thread",
    target: "agents",
    destination: paths.agentsCopy,
    replaced: false,
    link: { path: paths.claudeCopy, target: paths.agentsCopy },
    removed: [paths.codexCopy],
    warnings: [],
  })
  assertBundledCopy(paths.agentsCopy)
  assertLink(paths.claudeCopy, paths.agentsCopy)
  assertBundledCopy(fs.realpathSync(paths.claudeCopy))
  assertMissing(paths.codexCopy)
  assertUnrelatedKept()
})

test("claude installs in CLAUDE_CONFIG_DIR and removes the shared and legacy copies", (t) => {
  const home = temporaryDirectory(t)
  const paths = layout(home, {
    claudeHome: path.join(home, "claude-config"),
    codexHome: path.join(home, "codex-home"),
  })
  const env = { CLAUDE_CONFIG_DIR: paths.claudeHome, CODEX_HOME: paths.codexHome }
  const assertUnrelatedKept = addUnrelatedEntries(paths)
  writeStaleSkill(paths.agentsCopy)
  fs.symlinkSync(paths.agentsCopy, paths.claudeCopy)
  writeStaleSkill(paths.codexCopy)

  const result = runCli(home, ["install", "--skills", "claude"], env)

  assert.equal(result.stderr, "")
  assert.equal(result.status, 0)
  assert.equal(result.stdout, [
    `Installed codex-thread at ${paths.claudeCopy}`,
    `Removed ${paths.agentsCopy}`,
    `Removed ${paths.codexCopy}`,
    "",
  ].join("\n"))
  assertBundledCopy(paths.claudeCopy)
  assertMissing(paths.agentsCopy)
  assertMissing(paths.codexCopy)
  assertMissing(path.join(home, ".claude"))
  assertMissing(path.join(home, ".codex"))
  assertUnrelatedKept()
})

test("codex installs the shared copy without a Claude Code link and removes the other copies", (t) => {
  const home = temporaryDirectory(t)
  const paths = layout(home, { codexHome: path.join(home, "codex-home") })
  const assertUnrelatedKept = addUnrelatedEntries(paths)
  writeStaleSkill(paths.claudeCopy)
  writeStaleSkill(paths.codexCopy)

  const result = installJson(home, "codex", { CODEX_HOME: paths.codexHome })

  assert.deepEqual(result, {
    schemaVersion: "codex-thread.skill-install.v2",
    skill: "codex-thread",
    target: "codex",
    destination: paths.agentsCopy,
    replaced: false,
    link: null,
    removed: [paths.claudeCopy, paths.codexCopy],
    warnings: [],
  })
  assertBundledCopy(paths.agentsCopy)
  assertMissing(paths.claudeCopy)
  assertMissing(paths.codexCopy)
  assertUnrelatedKept()
})

test("replaces an existing folder or link in place without following the old link", (t) => {
  for (const existing of ["copy-is-folder", "copy-is-link"]) {
    const home = temporaryDirectory(t)
    const outside = temporaryDirectory(t)
    const paths = layout(home)
    const assertUnrelatedKept = addUnrelatedEntries(paths)
    writeStaleSkill(outside)
    if (existing === "copy-is-folder") {
      writeStaleSkill(paths.agentsCopy)
      fs.symlinkSync(outside, paths.claudeCopy)
    } else {
      fs.mkdirSync(path.dirname(paths.agentsCopy), { recursive: true })
      fs.symlinkSync(outside, paths.agentsCopy)
      writeStaleSkill(paths.claudeCopy)
    }

    const result = installJson(home, "agents")

    assert.equal(result.replaced, true, existing)
    assert.deepEqual(result.removed, [], existing)
    assertBundledCopy(paths.agentsCopy)
    assertLink(paths.claudeCopy, paths.agentsCopy)
    assert.equal(fs.readFileSync(path.join(outside, "SKILL.md"), "utf8"), "stale copy\n")
    assert.equal(fs.readFileSync(path.join(outside, "user-edited.md"), "utf8"), "stale extra\n")
    assertUnrelatedKept()
  }
})

test("agents skips the Claude Code link when the Claude Code home is missing", (t) => {
  const home = temporaryDirectory(t)
  const paths = layout(home)

  const result = runCli(home, ["install", "--skills", "agents"])

  assert.equal(result.stderr, "")
  assert.equal(result.status, 0)
  assert.equal(result.stdout, [
    `Installed codex-thread at ${paths.agentsCopy}`,
    "Warning: Skipped the Claude Code link because the Claude Code home does not exist."
      + ` (${paths.claudeHome})`,
    "",
  ].join("\n"))
  assertBundledCopy(paths.agentsCopy)
  assertMissing(paths.claudeHome)
  assertMissing(paths.codexHome)
})

test("claude fails without creating a missing Claude Code home or touching other copies", (t) => {
  const home = temporaryDirectory(t)
  const paths = layout(home)
  writeStaleSkill(paths.agentsCopy)

  const result = runCli(home, ["install", "--skills", "claude"])

  assert.equal(result.status, 3)
  assert.equal(result.stdout, "")
  const error = JSON.parse(result.stderr)
  assert.equal(error.code, "SKILL_INSTALL_FAILED")
  assert.equal(error.message, "The Claude Code home does not exist.")
  assert.equal(error.details.path, paths.claudeHome)
  assertMissing(paths.claudeHome)
  assert.equal(fs.readFileSync(path.join(paths.agentsCopy, "SKILL.md"), "utf8"), "stale copy\n")
})

test("removes the legacy copy through a symlinked Codex skills folder", (t) => {
  const home = temporaryDirectory(t)
  const paths = layout(home)
  const assertUnrelatedKept = addUnrelatedEntries(paths)
  writeStaleSkill(paths.codexCopy)
  // T3 Code runs Codex from a shadow home whose skills folder links to ~/.codex/skills
  const shadowHome = path.join(home, "t3-shadow")
  const shadowSkills = path.join(shadowHome, "skills")
  fs.mkdirSync(shadowHome)
  fs.symlinkSync(path.join(paths.codexHome, "skills"), shadowSkills)

  const result = runCli(home, ["install", "--skills", "agents"], { CODEX_HOME: shadowHome })

  assert.equal(result.stderr, "")
  assert.equal(result.status, 0)
  assert.equal(result.stdout, [
    `Installed codex-thread at ${paths.agentsCopy}`,
    `Linked ${paths.claudeCopy} -> ${paths.agentsCopy}`,
    `Removed ${path.join(shadowSkills, "codex-thread")}`,
    "",
  ].join("\n"))
  assertMissing(paths.codexCopy)
  assertLink(shadowSkills, path.join(paths.codexHome, "skills"))
  assertBundledCopy(paths.agentsCopy)
  assertLink(paths.claudeCopy, paths.agentsCopy)
  assertUnrelatedKept()
})

test("keeps the new copy when the Codex skills folder links to the install folder", (t) => {
  const home = temporaryDirectory(t)
  const paths = layout(home)
  fs.mkdirSync(paths.claudeHome)
  writeStaleSkill(paths.agentsCopy)
  fs.mkdirSync(paths.codexHome)
  fs.symlinkSync(path.dirname(paths.agentsCopy), path.join(paths.codexHome, "skills"))

  installJson(home, "agents")

  assertBundledCopy(paths.agentsCopy)
  assertLink(paths.claudeCopy, paths.agentsCopy)
})

test("refuses symlinked parents of the shared and Claude Code skills folders", (t) => {
  const cases = [
    { target: "agents", linked: ".agents" },
    { target: "codex", linked: path.join(".agents", "skills") },
    { target: "agents", linked: path.join(".claude", "skills") },
    { target: "claude", linked: ".claude" },
    // Stale copies under a linked folder are refused too
    { target: "claude", linked: ".agents", stale: path.join("skills", "codex-thread") },
    { target: "codex", linked: path.join(".claude", "skills"), stale: "codex-thread" },
  ]
  for (const { target, linked, stale } of cases) {
    const home = temporaryDirectory(t)
    const outside = temporaryDirectory(t)
    const paths = layout(home)
    fs.mkdirSync(paths.claudeHome)
    writeStaleSkill(paths.codexCopy)
    writeFile(path.join(outside, "sentinel.txt"), "outside\n")
    if (stale) writeStaleSkill(path.join(outside, stale))
    const linkedPath = path.join(home, linked)
    fs.mkdirSync(path.dirname(linkedPath), { recursive: true })
    if (linked === ".claude") fs.rmdirSync(linkedPath)
    fs.symlinkSync(outside, linkedPath)

    const result = runCli(home, ["install", "--skills", target])

    const label = `${target} with ${linked}`
    assert.equal(result.status, 3, label)
    assert.equal(result.stdout, "", label)
    const error = JSON.parse(result.stderr)
    assert.equal(error.code, "SKILL_INSTALL_FAILED", label)
    assert.equal(error.details.path, linkedPath, label)
    assert.equal(fs.readFileSync(path.join(outside, "sentinel.txt"), "utf8"), "outside\n", label)
    const outsideEntries = stale ? [stale.split(path.sep)[0], "sentinel.txt"] : ["sentinel.txt"]
    assert.deepEqual(fs.readdirSync(outside).sort(), outsideEntries.sort(), label)
    if (stale) {
      assert.equal(fs.readFileSync(path.join(outside, stale, "SKILL.md"), "utf8"), "stale copy\n", label)
    }
    assert.equal(fs.readFileSync(path.join(paths.codexCopy, "SKILL.md"), "utf8"), "stale copy\n", label)
  }
})

test("requires exactly one known target and rejects the removed replace flags", (t) => {
  const home = temporaryDirectory(t)
  const cases = [
    { args: [], message: USAGE },
    { args: ["--skills"], message: USAGE },
    { args: ["--skills", "--format", "json"], message: USAGE },
    { args: ["--skills", "agents", "--skills", "claude"], message: USAGE },
    { args: ["--skills", "agents", "claude"], message: USAGE },
    { args: ["--skills", "agents,claude"], message: USAGE },
    { args: ["--skills", "all"], message: USAGE },
    { args: ["--skills", "codex", "--backup"], message: "Unknown option: --backup" },
    { args: ["--skills", "codex", "--overwrite"], message: "Unknown option: --overwrite" },
  ]
  for (const { args, message } of cases) {
    const result = runCli(home, ["install", ...args])
    const label = args.join(" ")
    assert.equal(result.status, 3, label)
    assert.equal(result.stdout, "", label)
    const error = JSON.parse(result.stderr)
    assert.equal(error.code, "INVALID_ARGUMENTS", label)
    assert.equal(error.message, message, label)
  }
  assert.deepEqual(fs.readdirSync(home), [])
})

test("help says agents covers both Claude Code and Codex", (t) => {
  const result = runCli(temporaryDirectory(t), ["--help"])

  assert.equal(result.status, 0)
  assert.match(result.stdout, /codex-thread install --skills agents\|claude\|codex\n/u)
  assert.match(result.stdout, /\n {2}agents {2}Claude Code and Codex\. /u)
  assert.match(result.stdout, /\n {2}claude {2}Claude Code only\. /u)
  assert.match(result.stdout, /\n {2}codex {3}Codex only\. /u)
})
