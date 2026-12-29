// Pure: copied into the hub plugin (ADR 0001). The files by which the hub's `/restart` and the rein that waits in the
// person's terminal talk, in the run's folder (ADR 0033, section 5).

/** A folder with one empty file for each rein that waits for the lead now, named by its process id. */
export const waitingDir = (stateDir: string, run: string): string => `${stateDir}/${run}/waiting`;

/** That the person typed `/restart`: it holds the time and nothing else, and only its being there counts. */
export const restartRequestPath = (stateDir: string, run: string): string => `${stateDir}/${run}/restart-request`;
