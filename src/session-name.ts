import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}

/** Claude Code stores a project's transcripts under its cwd with every non-alphanumeric char turned into `-`. */
export function encodeProjectDir(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

export function sessionBase(cwd: string, persona: string): string {
  const folder = basename(cwd) || 'root';
  return `${folder}-${persona}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `<base>-NN` where NN is one past the highest number already used for that base. */
export function nextSessionName(base: string, existingNames: Iterable<string>): string {
  const pattern = new RegExp(`^${escapeRegExp(base)}-(\\d+)$`);
  let highest = 0;
  for (const name of existingNames) {
    const match = pattern.exec(name);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${base}-${String(highest + 1).padStart(2, '0')}`;
}

function safeRead(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

function safeList(dir: string): string[] {
  try {
    return existsSync(dir) ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

/**
 * Session names already used in `cwd` that contain `needle`: from running sessions
 * (`sessions/*.json`) and from saved transcripts (`custom-title` lines in `projects/<cwd>/*.jsonl`).
 * Read-only and best effort: anything unreadable is skipped.
 */
export function collectSessionNames(claudeDir: string, cwd: string, needle: string): Set<string> {
  const names = new Set<string>();

  const sessionsDir = join(claudeDir, 'sessions');
  for (const file of safeList(sessionsDir)) {
    if (!file.endsWith('.json')) continue;
    const text = safeRead(join(sessionsDir, file));
    if (!text?.includes(needle)) continue;
    try {
      const data = JSON.parse(text) as { cwd?: unknown; name?: unknown };
      if (data.cwd === cwd && typeof data.name === 'string') names.add(data.name);
    } catch {
      // Not JSON we understand; ignore.
    }
  }

  const projectDir = join(claudeDir, 'projects', encodeProjectDir(cwd));
  for (const file of safeList(projectDir)) {
    if (!file.endsWith('.jsonl')) continue;
    const text = safeRead(join(projectDir, file));
    if (!text?.includes(needle)) continue;
    for (const line of text.split('\n')) {
      if (!line.includes('"custom-title"') || !line.includes(needle)) continue;
      try {
        const entry = JSON.parse(line) as { type?: unknown; customTitle?: unknown };
        if (entry.type === 'custom-title' && typeof entry.customTitle === 'string') {
          names.add(entry.customTitle);
        }
      } catch {
        // Partial line; ignore.
      }
    }
  }

  return names;
}

export function suggestSessionName(
  cwd: string,
  persona: string,
  claudeDir: string = claudeConfigDir(),
): string {
  const base = sessionBase(cwd, persona);
  return nextSessionName(base, collectSessionNames(claudeDir, cwd, base));
}
