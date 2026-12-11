import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { InvalidArgumentsError, SkillInstallationError } from "./errors.js"

export const SKILL_NAME = "codex-thread"
export const SKILL_TARGETS = Object.freeze(["agents", "claude", "codex"])
export const SKILL_FILES = Object.freeze([
  "SKILL.md",
  "agents/openai.yaml",
  "references/cli.md",
  "references/workflows.md",
])

const SKILL_INSTALL_SCHEMA_VERSION = "codex-thread.skill-install.v2"
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const BUNDLED_SKILL_ROOT = path.join(PACKAGE_ROOT, "skills", SKILL_NAME)

function exists(filePath) {
  try {
    fs.lstatSync(filePath)
    return true
  } catch (error) {
    if (error?.code === "ENOENT") return false
    throw error
  }
}

function assertRegularFile(filePath, details) {
  let stat
  try {
    stat = fs.lstatSync(filePath)
  } catch (error) {
    throw new SkillInstallationError("A bundled skill file is missing or unreadable.", {
      ...details,
      path: filePath,
      reason: error?.code === "ENOENT" ? "missing" : "unreadable",
    }, error)
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new SkillInstallationError("A bundled skill entry must be a regular file.", {
      ...details,
      path: filePath,
    })
  }
}

export function validateBundledSkill(sourceRoot = BUNDLED_SKILL_ROOT) {
  const root = path.resolve(sourceRoot)
  let stat
  try {
    stat = fs.lstatSync(root)
  } catch (error) {
    throw new SkillInstallationError("The bundled skill was not found.", { sourceRoot: root }, error)
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new SkillInstallationError("The bundled skill source must be a regular directory.", {
      sourceRoot: root,
    })
  }
  for (const relativePath of SKILL_FILES) {
    assertRegularFile(path.join(root, relativePath), { sourceRoot: root, relativePath })
  }
  return root
}

export function resolveSkillInstallTarget(target, {
  homeDirectory = os.homedir(),
  env = process.env,
} = {}) {
  if (!SKILL_TARGETS.includes(target)) {
    throw new InvalidArgumentsError("Skill target must be agents, claude, or codex.", {
      field: "target",
      value: target,
    })
  }
  if (typeof homeDirectory !== "string" || homeDirectory.trim() === "") {
    throw new InvalidArgumentsError("homeDirectory must be a non-empty path.", {
      field: "homeDirectory",
    })
  }

  const home = path.resolve(homeDirectory)
  const claudeHome = env.CLAUDE_CONFIG_DIR
    ? path.resolve(env.CLAUDE_CONFIG_DIR)
    : path.join(home, ".claude")
  const codexHome = env.CODEX_HOME
    ? path.resolve(env.CODEX_HOME)
    : path.join(home, ".codex")
  const skillsRoots = Object.freeze({
    agents: path.join(home, ".agents", "skills"),
    claude: path.join(claudeHome, "skills"),
    codex: path.join(codexHome, "skills"),
  })
  const entries = {
    agents: path.join(skillsRoots.agents, SKILL_NAME),
    claude: path.join(skillsRoots.claude, SKILL_NAME),
    codex: path.join(skillsRoots.codex, SKILL_NAME),
  }

  return Object.freeze({
    target,
    claudeHome,
    skillsRoots,
    destination: target === "claude" ? entries.claude : entries.agents,
    link: target === "agents" ? entries.claude : null,
    stale: Object.freeze(target === "agents"
      ? [entries.codex]
      : target === "claude"
        ? [entries.agents, entries.codex]
        : [entries.claude, entries.codex]),
  })
}

function assertDirectoryChain(directory) {
  const resolved = path.resolve(directory)
  const parsed = path.parse(resolved)
  const parts = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean)
  let candidate = parsed.root

  for (const part of parts) {
    candidate = path.join(candidate, part)
    if (!exists(candidate)) continue
    const stat = fs.lstatSync(candidate)
    if (stat.isSymbolicLink()) {
      throw new SkillInstallationError("The skills folder path contains a symbolic link.", {
        path: candidate,
      })
    }
    if (!stat.isDirectory()) {
      throw new SkillInstallationError("A skills folder parent is not a directory.", {
        path: candidate,
      })
    }
  }
}

function copySkill(source, destination) {
  for (const relativePath of SKILL_FILES) {
    const target = path.join(destination, relativePath)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(source, relativePath), target, fs.constants.COPYFILE_EXCL)
  }
}

export function installBundledSkill(target, {
  homeDirectory = os.homedir(),
  env = process.env,
  sourceRoot = BUNDLED_SKILL_ROOT,
} = {}) {
  const source = validateBundledSkill(sourceRoot)
  const plan = resolveSkillInstallTarget(target, { homeDirectory, env })
  const hasClaudeHome = exists(plan.claudeHome)
  if (plan.target === "claude" && !hasClaudeHome) {
    throw new SkillInstallationError("The Claude Code home does not exist.", {
      path: plan.claudeHome,
    })
  }

  // Check every folder this run writes to before changing anything
  const link = plan.link && hasClaudeHome ? plan.link : null
  const stale = plan.stale.filter(exists)
  assertDirectoryChain(path.dirname(plan.destination))
  if (link) assertDirectoryChain(path.dirname(link))
  for (const entry of stale) {
    // T3 Code points CODEX_HOME at a shadow home whose skills folder is a link
    if (path.dirname(entry) !== plan.skillsRoots.codex) assertDirectoryChain(path.dirname(entry))
  }

  const replaced = exists(plan.destination)
  try {
    // Remove stale copies first in case a Codex skills folder links to the install folder
    for (const entry of stale) fs.rmSync(entry, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(plan.destination), { recursive: true })
    fs.rmSync(plan.destination, { recursive: true, force: true })
    copySkill(source, plan.destination)
    if (link) {
      fs.mkdirSync(path.dirname(link), { recursive: true })
      fs.rmSync(link, { recursive: true, force: true })
      // Junctions need no admin rights on Windows. Other platforms ignore the type
      fs.symlinkSync(plan.destination, link, "junction")
    }
  } catch (error) {
    throw new SkillInstallationError("Unable to install the bundled skill.", {
      source,
      destination: plan.destination,
    }, error)
  }

  return Object.freeze({
    schemaVersion: SKILL_INSTALL_SCHEMA_VERSION,
    skill: SKILL_NAME,
    target: plan.target,
    destination: plan.destination,
    replaced,
    link: link ? { path: link, target: plan.destination } : null,
    removed: stale,
    warnings: plan.link && !link
      ? [{
          code: "CLAUDE_HOME_MISSING",
          message: "Skipped the Claude Code link because the Claude Code home does not exist.",
          details: { path: plan.claudeHome },
        }]
      : [],
  })
}

export function bundledSkillRoot() {
  return BUNDLED_SKILL_ROOT
}
