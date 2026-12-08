/** How Claude Code should ask for permissions. `yolo` skips every check. */
export const PERMISSION_MODES = ['yolo', 'default', 'acceptEdits', 'plan'];
/** Start a fresh session, continue the latest one, or pick one to resume. */
export const SESSION_MODES = ['new', 'continue', 'resume'];
export const DEFAULT_LANG = 'en';
export function isPermissionMode(value) {
    return PERMISSION_MODES.includes(value);
}
