/**
 * The server of a team's tools (ADR 0022, section 5), without the SDK, because every session of a team starts one.
 * Started as `node <this file>`, with `--send` for a session that is offered `send_message` (ADR 0025, section 3); the
 * tools are team-tools.ts, the protocol is protocol.ts.
 */
import { serveTools } from './protocol.js';
import { callTeamTool, SEND_ARGUMENT, TEAM_SERVER, teamToolsOf } from './team-tools.js';

const tools = teamToolsOf(process.argv.includes(SEND_ARGUMENT));

serveTools({
  name: TEAM_SERVER,
  // The connection is made for a team alone: a server started by hand outside one offers nothing.
  tools: () => (process.env.REIN_TEAM_RUN ? tools : []),
  call: (name, args) => callTeamTool(name, args, tools),
});
