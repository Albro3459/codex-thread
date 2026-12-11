# Changelog

Notable changes to `codex-thread`, by release.

## 0.2.1

- `install --skills` takes one target: `agents` (Claude Code and Codex),
  `claude`, or `codex`
- Install `agents` and `codex` in `~/.agents/skills`. `agents` also adds a
  `codex-thread` link to the shared copy in the Claude Code skills folder
- Remove `codex-thread` from the skills folders the target doesn't use,
  including the legacy `${CODEX_HOME}/skills` copy
- Always replace the existing skill in place and drop `--backup` and
  `--overwrite`
- Print what was installed, linked, and removed
- Move skill install JSON to `codex-thread.skill-install.v2`
- `installBundledSkill` and `resolveSkillInstallTarget` take the new targets.
  `installBundledSkill` drops the `overwrite`, `backup`, and `randomBytes`
  options

## 0.2.0

- Follow stored thread changes through bounded or interactive polling
- Inspect subagent metadata and explicit parent relationships
- Add versioned tail and participant output schemas

## 0.1.0

- Read local Codex threads through a short-lived app-server process
- List active or archived thread metadata and search titles
- Select exact turns or recent turn windows
- Emit versioned JSON and chronological JSONL
- Diagnose Codex setup and install the bundled Codex skill
