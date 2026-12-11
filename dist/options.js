/** How Claude Code should ask for permissions. `yolo` skips every check. */
export const PERMISSION_MODES = ['yolo', 'default', 'acceptEdits', 'plan'];
/** Start a fresh session, continue the latest one, or pick one to resume. */
export const SESSION_MODES = ['new', 'continue', 'resume'];
export const DEFAULT_LANG = 'en';
/** Effort levels Claude Code accepts with `--effort`. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
export function isEffort(value) {
    return EFFORT_LEVELS.includes(value);
}
/** The cost tiers a team can run in; `medium` is each persona's `model:`/`effort:`. */
export const TIERS = ['low', 'medium', 'high'];
export const DEFAULT_TIER = 'medium';
export function isTier(value) {
    return TIERS.includes(value);
}
export function isPermissionMode(value) {
    return PERMISSION_MODES.includes(value);
}
