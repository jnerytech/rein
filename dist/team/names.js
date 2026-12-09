import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { isValidName, RESERVED_TEAM_NAMES } from './definition.js';
function gitBranch(cwd) {
    try {
        const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        return branch && branch !== 'HEAD' ? branch : undefined;
    }
    catch {
        return undefined;
    }
}
export function namePrompt(ctx, branch) {
    const members = ctx.members.map((m) => `${m.persona}${m.description ? ` (${m.description})` : ''}`).join('; ');
    return [
        `Suggest 4 short names for a team of Claude Code sessions working in the project folder "${basename(ctx.cwd)}"${branch ? ` (git branch ${branch})` : ''}.`,
        `Members: ${members}.`,
        'Rules: lowercase letters, digits and hyphens only, at most 20 characters, do not repeat the project name, evocative of what this team will do.',
        'Answer with the names only, one per line.',
    ].join('\n');
}
/** Keeps the lines of Claude's answer that are usable team names. */
export function parseNames(output, max = 4) {
    const names = output
        .split('\n')
        .map((line) => line.trim().replace(/^[-*\d.)\s`"']+/, '').replace(/[`"'.,]+$/, '').toLowerCase())
        .filter((n) => n.length <= 20 && isValidName(n) && !RESERVED_TEAM_NAMES.has(n));
    return [...new Set(names)].slice(0, max);
}
/**
 * Asks Claude (haiku, no tools, not saved as a session, run outside the project) for team names.
 * Resolves to [] on any failure or after `timeoutMs`, so the menu never waits long.
 */
export function suggestNamesWithClaude(bin, ctx, timeoutMs = 20000) {
    return new Promise((resolve) => {
        let output = '';
        let done = false;
        const finish = (names) => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            resolve(names);
        };
        let child;
        try {
            child = spawn(bin, ['-p', '--model', 'haiku', '--no-session-persistence', '--tools', '', '--', namePrompt(ctx, gitBranch(ctx.cwd))], { cwd: tmpdir(), stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, CLAUDE_CODE_AUTO_CONNECT_IDE: 'false' } });
        }
        catch {
            resolve([]);
            return;
        }
        const timer = setTimeout(() => {
            child.kill();
            finish([]);
        }, timeoutMs);
        child.stdout.on('data', (chunk) => (output += chunk.toString()));
        child.on('error', () => finish([]));
        child.on('close', (code) => finish(code === 0 ? parseNames(output) : []));
    });
}
