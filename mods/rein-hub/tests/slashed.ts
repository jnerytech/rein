/**
 * A path as the fake disks key it. On Windows the engine hands a mock the path it resolved there, `C:\home\u\…` for
 * `/home/u/…`, so every mock of the file system passes what it is given through here.
 */
export const slashed = (path: string): string => path.replace(/^[A-Za-z]:(?=\\)/, '').replaceAll('\\', '/')
