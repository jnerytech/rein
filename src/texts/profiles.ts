/** Gateway profiles and the `.env` files that hold them, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */
import type { Note, NoteCode } from '../env-profile.js';

/** What `profile add` is about to write, without the key: what `summary` says. */
interface ProfileSummary {
  name: string;
  url: string;
  models: string[];
  family: string;
  search: string;
  mode: string;
  file: string;
  fileMode: string;
  api: string;
  thinking: string;
}

/** The first names of a list that may be long, and how many more there are. */
const firstOf = (names: string[]): string => [...names.slice(0, 8), ...(names.length > 8 ? [`+${names.length - 8}`] : [])].join(', ');

export const profilesEn = {
  profileSession: {
    notice: (host: string, file: string, name: string): string => `profile ${name}: gateway ${host} from ${file}; your claude.ai login is not used.`,
    tokenNotice: 'the key is in the environment of this session; commands, hooks and MCP servers can read it.',
    noBackground: (name: string, flag: string, openai: boolean): string =>
      openai
        ? `Profile ${name} cannot start with ${flag}: rein's local translator stops when rein ends, so the background session would have no gateway. Start without ${flag}; only a profile in helper mode, with an Anthropic API gateway, works in the background.`
        : `Profile ${name} cannot start with ${flag}: in token mode the key is only in the environment, which a background session does not get, or keeps and passes to other sessions. Start without ${flag}, or use REIN_KEY_MODE=helper (the default), which works in the background.`,
    keySet: (file: string, token: boolean): string => `key: set, read from ${file}${token ? ' (put in the environment of claude as ANTHROPIC_AUTH_TOKEN)' : ''}`,
    willAsk: (file: string, origin: string): string => `rein will ask, when it starts, whether ${file} may send this project's code to ${origin} (it stops where there is no terminal).`,
    terminalIgnored: (names: string[]): string => `${names.join(', ')} in this terminal is not a source of a profile and is ignored: profiles come from the files (.env.local, .env and your user file).`,
    flagsTogether: '--profile and --no-env cannot be used together.',
    unknown: (name: string, known: string[]): string => `No profile named ${name} in the profile files. Profiles: ${known.join(', ') || '(none)'}.`,
    /** The profile of `rein profile use`, which no file has any more. */
    unknownSaved: (name: string, known: string[]): string =>
      `This project uses profile ${name}, and no profile file has it. Profiles: ${known.join(', ') || '(none)'}. Choose another:\n  rein profile use <name>\nOr stop using one here, which says the account the sessions go back to:\n  rein profile use --none`,
    unknownForTeam: (name: string, known: string[]): string =>
      `This team was set to use profile ${name}, and no profile file has it. Profiles: ${known.join(', ') || '(none)'}. Start it with --profile <name>, or with --no-env for none. Or add the profile again:\n  rein profile add ${name}`,
    unknownInFile: (name: string, file: string, known: string[]): string =>
      `REIN_PROFILE in ${file} names profile ${name}, and no profile file has it. Profiles: ${known.join(', ') || '(none)'}. Change that line or take it out.`,
    unknownForMember: (member: string, name: string, known: string[]): string =>
      `Member ${member} is set to use profile ${name}, and no profile file has it. Profiles: ${known.join(', ') || '(none)'}. Give it another with --profiles ${member}=<name>, or choose again in the menu of rein team.`,
    unknownNamed: (name: string, known: string[]): string =>
      `No profile named ${name} in the profile files. Profiles: ${known.join(', ') || '(none)'}. A team keeps the profile it started with: to go on with it, add one of the same name and address:\n  rein profile add ${name}`,
    problems: (name: string, lines: string[]): string => {
      const listed = lines.map((line) => `  ${line}`).join('\n');
      return `Profile ${name} cannot be used:\n${listed}`;
    },
    syntax: (lines: string[]): string => {
      const listed = lines.map((line) => `  ${line}`).join('\n');
      return `A profile file has a broken line, so the session stops:\n${listed}`;
    },
    ownGateway: (name: string, yours: string, theirs: string): string =>
      `Your own settings send sessions to ${yours}, and profile ${name} goes to ${theirs}. rein does not choose between two gateways: take one out, or start with --no-env.`,
    ownToken: (name: string, file: string): string =>
      `${file} sets ANTHROPIC_AUTH_TOKEN, and it would replace the key of profile ${name} (REIN_KEY_MODE=token), or go to its gateway. Take it out of that file, or use REIN_KEY_MODE=helper.`,
    configDirDiffers: (exported: string, profile: string): string => `CLAUDE_CONFIG_DIR is ${exported} here, and the profile's REIN_CONFIG_DIR is ${profile}. Unset one of them.`,
    configDirBad: (dir: string, why: 'not-owner' | 'in-repository' | 'not-folder'): string =>
      `REIN_CONFIG_DIR ${dir} is not used: ${{ 'not-owner': 'it belongs to another user', 'in-repository': 'it is inside a git repository', 'not-folder': 'it is not a folder' }[why]}.`,
    translatorNotice: "this profile's gateway speaks the OpenAI API: the session goes through rein's local translator, which keeps the gateway's key and gives claude one of its own.",
    translatorRefused: (reason: 'address' | 'tls' | 'start'): string =>
      ({
        address: "the translator did not start: the gateway's address is not one it accepts (it must be https, or http on this machine).",
        tls: 'the translator did not start: the certificate check is switched off (NODE_TLS_REJECT_UNAUTHORIZED=0). Take that out and start again.',
        start: 'the translator did not start: rein could not open its local port.',
      })[reason] ?? 'the translator did not start.',
    thinkingRefused: (name: string): string => `The gateway of profile ${name} refused the field that turns reasoning off, so rein sent the requests without it: the model decides by itself whether to reason. To leave that choice to the server:\n  rein profile edit ${name}`,
    translatorNoModel: (name: string): string => `Profile ${name} speaks the OpenAI API and names no model, so there is no model to send. Add REIN_MODEL_<FAMILY>=<name> to its file.`,
    question: (name: string, file: string, origin: string, via: 'address' | 'choice', api: 'anthropic' | 'openai'): string => {
      const through = api === 'openai' ? ", through rein's translator" : '';
      return via === 'address'
        ? `${file} sends this project's code to ${origin}${through} (profile ${name}), not to your claude.ai login. That server sees the code and decides the commands the agent runs. Go on?`
        : `${file} chooses profile ${name} of your user file, which sends this project's code to ${origin}${through}, not to your claude.ai login. That server sees the code and decides the commands the agent runs. Go on?`;
    },
    noTerminal: (file: string, origin: string): string =>
      `${file} would send this project's code to ${origin}, and rein has to ask whether to go on. There is no terminal to ask in: run rein in a terminal once, and the answer is kept.`,
    declined: 'Stopped, as you answered no. Take the profile out of the project file, or put it in your user file.',
    keyRefused: (reason: string): string => `The key of the profile cannot be read: ${reason}`,
    teamConfigDir: (name: string): string =>
      `Profile ${name} has a Claude Code folder of its own (REIN_CONFIG_DIR), and a team has one folder for all its sessions. Use a profile without it for the team, or start a solo session.`,
    teamNoProfile: 'This team started without a profile, so it does not use the one the .env files have now: a .env never moves a team to another account.',
    teamFileProfile: (file: string): string => `${file} names a profile, and it is ignored: profile names never go in a team file that is committed. Use --profile, or your private choice for the team.`,
    badProfiles: (entry: string): string => `--profiles takes persona=profile or member=profile, separated by commas; "${entry}" is not.`,
    unknownProfileTarget: (key: string, known: string[]): string => `--profiles names ${key}, which is no persona or member of this team. Known: ${known.join(', ') || '(none)'}.`,
    hostChanged: (name: string, was: string, now: string): string =>
      `Profile ${name} sent this team's sessions to ${was}, and the files now say ${now}. If you go on, the key of the profile goes to ${now}, and that server decides the commands the agents run. Go on?`,
    hostChangedNoTerminal: (name: string, was: string, now: string): string =>
      `Profile ${name} sent this team's sessions to ${was}, and the files now say ${now}: the key would go to ${now}, and rein has to ask first. There is no terminal to ask in, so nothing was started. Run the command in a terminal.`,
    hostChangedDeclined: (name: string, was: string): string => `Stopped, as you answered no: profile ${name} stays with ${was} for this team. Put the old address back in the files, or start a new team.`,
    memberHostChanged: (name: string, was: string, now: string): string =>
      `Profile ${name} sent this team's sessions to ${was}, and the files now say ${now}, so the member did not start. Run this in a terminal, which asks before the key goes to ${now}:\n  rein team resume`,
    contextHostChanged: (name: string, was: string, now: string): string =>
      `Profile ${name} sent this team's sessions to ${was}, and the files now say ${now}, so the context session did not open. First run this in a terminal, which asks before the key goes to ${now}:\n  rein team resume\nThen run the command with --context again.`,
  },
  profileCmd: {
    badName: (name: string): string => `${name} is not a profile name: lowercase letters, digits and hyphens, and not env, default, gateway, model, tool, config or profile.`,
    valueWhy: {
      'bad-url': 'not an address rein accepts (https, or http only for localhost, 127.0.0.1 and ::1; no user, password, query or fragment)',
      'bad-key': 'must be printable ASCII with no space, up to 4096 characters',
      'bad-model': 'must have 1 to 128 of letters, digits and . _ : / @ -',
      'bad-default': 'must be opus, sonnet, haiku or fable',
      'bad-tool-search': 'must be on or off',
      'bad-key-mode': 'must be helper or token',
      'bad-api': 'must be anthropic or openai',
      'bad-thinking': 'must be on or off',
      'bad-config-dir': 'must be an absolute path',
    },
    badValue: (key: string, why: string): string => `${key} is not accepted: ${why}.`,
    none: 'none',
    qName: 'Name of the profile',
    qUrl: 'Address of the gateway (https://...)',
    qModel: (family: string): string => `Model name of the ${family} family on the gateway (empty: none)`,
    qDefault: 'Which family is the default model?',
    qApi: 'Which API does the gateway speak?',
    apiAnthropic: 'Anthropic (/v1/messages): claude talks to the gateway directly',
    apiOpenai: "OpenAI (/chat/completions), through rein's translator: the kind a NVIDIA NIM or vLLM gateway is",
    qThinking: 'Ask the model to reason (REIN_THINKING)?',
    thinkingServer: 'as the server decides (rein says nothing about it)',
    thinkingOff: 'off (ask the model not to reason)',
    thinkingOn: 'on (the model reasons first, and the answer is slower)',
    keyModeNeedsAnthropic: 'The key mode is for a gateway that speaks the Anthropic API: with the OpenAI API the key never goes to claude.',
    thinkingNeedsOpenai: 'Thinking is for a gateway that speaks the OpenAI API: use --api openai.',
    qToolSearch: 'Tool search (ENABLE_TOOL_SEARCH)?',
    qKeyMode: 'How does the key reach claude?',
    keyModeHelper: 'helper (a script reads the file when claude asks; the key is not in the environment)',
    keyModeToken: 'token (put in the environment of claude: commands and hooks can read it)',
    qWhere: 'Where is the profile saved?',
    whereUser: 'your user file (all your projects)',
    whereProject: 'this project (.env.local)',
    qKey: 'Key of the gateway (hidden)',
    qKeyKeep: 'The key of the profile',
    keyKeep: 'keep it',
    keyReplace: 'replace it',
    keyEmpty: 'The key cannot be empty.',
    qExclude: 'git does not ignore .env.local. Add /.env.local to .git/info/exclude (only on this machine)?',
    excludeRefused: 'rein did not touch .git/info/exclude: it or its folder is a symbolic link.',
    summary: ({ name, url, models, family, search, mode, file, fileMode, api, thinking }: ProfileSummary): string[] => {
      const level = thinking ? ` (thinking ${thinking})` : '';
      return [
        `profile: ${name}`,
        `address: ${url}`,
        `API: ${api}${level}`,
        `models: ${models.join(', ') || '(none)'}`,
        `default model: ${family || '(none)'}`,
        `tool search: ${search || '(not set)'}`,
        ...(mode ? [`key mode: ${mode}`] : []),
        'key: set',
        fileMode ? `file: ${file} (mode ${fileMode})` : `file: ${file}`,
      ];
    },
    qSave: 'Save?',
    notSaved: 'Nothing was saved.',
    saved: (name: string, file: string): string => `Profile ${name} saved in ${file}.`,
    equivalent: (command: string): string => `The same without the questions (the key is always asked, in a terminal):\n  ${command}`,
    qTest: 'Test the models now?',
    exists: (name: string): string => `Profile ${name} already exists. To change it:\n  rein profile edit ${name}`,
    noTerminalAdd: 'rein profile add asks its questions in a terminal, and this is not one, so nothing was written. Edit the profile file yourself, or copy a profile into it:\n  rein profile import <file>',
    noTerminalKey: 'rein profile key asks for the key in a hidden field, in a terminal, and this is not one. Nothing was written.',
    noTerminalRemove: 'rein profile remove asks before it removes, in a terminal, and this is not one. Nothing was removed.',
    noTerminalImport: 'rein profile import asks before it copies a key to your user file, in a terminal, and this is not one. Nothing was copied.',
    defaultNeedsModel: (family: string): string => `The default model is ${family}, and that family has no model name.`,
    edited: (name: string, file: string): string => `Profile ${name} changed in ${file}.`,
    willAsk: 'The address changed, so rein asks again before the next session of this project sends code there.',
    nothingToChange: 'Nothing to change: name what to change with --url, --opus, --sonnet, --haiku, --fable, --default, --tool-search or --key-mode, or run it in a terminal to be asked.',
    noTerminalUrl: 'A new address decides where the key goes, so rein asks before it changes, in a terminal, and this is not one. Nothing was changed.',
    qNewAddress: (name: string, newOrigin: string, oldOrigin: string): string => `The key of ${name} will go to ${newOrigin} (it went to ${oldOrigin || 'no address'}), with the code of every project that uses it. Change the address?`,
    nothingChanged: 'Nothing was changed.',
    envByHand: 'The unnamed profile (REIN_GATEWAY_URL and the like) is not changed by these commands: edit the file by hand, or copy it:\n  rein profile import <file> --as <name>',
    keySaved: (name: string, file: string): string => `The key of profile ${name} was replaced in ${file}.`,
    qRemove: (name: string, file: string): string => `Remove profile ${name} from ${file}? Only its lines go; the rest of the file stays.`,
    inUseBy: (name: string, projects: string[], teams: string[]): string =>
      [`Profile ${name} is in use. Without it, these do not start until they have another:`, ...projects.map((folder) => `  project ${folder}`), ...teams.map((team) => `  team ${team}`)].join('\n'),
    afterRemoval: (name: string): string => `In each project that used it, pick another profile, or none:\n  rein profile use <name>\n  rein profile use --none\nA running team goes on with it only if you add it again:\n  rein profile add ${name}\nA saved team that used it asks for another when it starts: --profile <name>, or --profiles <member>=<name>.`,
    notRemoved: 'Nothing was removed.',
    removed: (name: string, file: string): string => `Profile ${name} removed from ${file}.`,
    using: (name: string): string => `This project's sessions use profile ${name}.`,
    /** `account`: what the sessions go back to; undefined when a file's choice stops them, which the next line says. */
    usingNone: (account: string | undefined): string => 'This project has no profile saved now.' + (account ? ` Its sessions use: ${account}.` : ''),
    account: (label: string): string => `profile ${label}, from the profile files`,
    ownAccount: 'your own Claude Code account',
    notInSession: (command: string): string => `The account of a project is not changed from inside a session. Run this in your own terminal:\n  ${command}`,
    /** Removing the project's own profile when the user's file has one of the same name. */
    sameNameNext: (name: string, origin: string): string => `Your user file has a profile ${name} too. Without this one, the sessions of this project that use ${name} go to that one: ${origin || 'no address'}.`,
    listNone: 'No profiles. To add one:\n  rein profile add\n  rein profile import <file>',
    listRow: (name: string, origin: string, where: string, api: string): string => `${name}  ${origin}  [${where}]  ${api}`,
    hasProblem: 'has a problem:',
    writeRefused: (why: string, file: string): string =>
      `rein did not write ${file}: ${({ 'windows-drive': 'it is on a drive of Windows, which keeps no file modes, so the key would be readable by others', 'outside-home': 'it is outside your user folder, where rein cannot tell who can read or change it', 'not-regular': 'it is a link or not a regular file', 'not-owner': 'it belongs to another user', 'others-write': 'other users can write to it', mode: 'its mode is not 600 after the write' } as Record<string, string>)[why] ?? why}.`,
    notAccepted: (name: string, origin: string): string => `Profile ${name} is in a project file and no one accepted it for ${origin} yet. Start a session with it in a terminal, and answer the question, or save it again:\n  rein profile add`,
    noModels: (name: string): string => `Profile ${name} has no model name to test.`,
    outcome: (name: string, family: string, model: string, result: string, status: number): string =>
      ({
        ok: `${family} (${model}): answered.`,
        'key-refused': `${family}: the gateway refused the key of profile ${name}.`,
        'model-refused': `${family}: the gateway refused model ${model} of profile ${name}. Check REIN_MODEL_${String(family).toUpperCase()} against the gateway's list.`,
        'access-denied': `${family}: access denied by the gateway.`,
        redirect: `${family}: the gateway redirected the request; rein does not follow it (the key would leave the profile's address).`,
        timeout: `${family}: timed out.`,
        unexpected: `${family}: the gateway answered with status ${status}.`,
        unreachable: `${family}: the gateway could not be reached.`,
        'wrong-address-or-model': `${family}: the address or the name of the model ${model} is wrong.`,
        'not-openai': `${family}: the address does not look like an OpenAI gateway.`,
        'not-chat': `${family}: the gateway answered something that is not a chat-completions answer.`,
        broken: `${family}: the gateway did not finish its answer properly.`,
        'no-tool': `${family}: this model does not seem to call tools: Claude Code will not do much.`,
        'tool-unknown': `${family}: could not tell whether this model calls tools: its answer reached the test's token limit first.`,
        'address-refused': `${family}: the address of profile ${name} is not one the translator accepts.`,
        'tls-refused': `${family}: the certificate check is switched off (NODE_TLS_REJECT_UNAUTHORIZED=0), so rein does not send the key. Unset it and try again.`,
      } as Record<string, string>)[result] ?? `${family}: result ${result}`,
    steps: { stream: 'streaming', tool: 'tool call' },
    proxyNote: "This test does not use HTTPS_PROXY: a gateway that is reachable only through a proxy times out here and still works in a session.",
    proxyNoteOpenai: "rein never sends the requests of an OpenAI gateway through a proxy (HTTPS_PROXY is not used, not even with NODE_USE_ENV_PROXY=1): a gateway reachable only through a proxy does not work with this profile.",
    sourceRefused: (why: string, file: string): string =>
      `${file} is not used: ${({ missing: 'it is not there', link: 'it is a symbolic link', 'not-file': 'it is not a regular file', 'too-big': 'it is over 64 KB', unreadable: 'it cannot be read', 'not-owner': 'it belongs to another user', 'others-write': 'other users can write to it', 'not-json': 'it is not valid JSON', tracked: 'git tracks it', 'git-unknown': 'git cannot tell whether it tracks it' } as Record<string, string>)[why] ?? why}.`,
    notInFile: (name: string): string => `The file has no profile named ${name}.`,
    nothingToCopy: (file: string): string => `Nothing to copy from ${file}.`,
    asNeedsOne: '--as gives one name, and the file has several profiles: pick one with --name.',
    needsAs: (name: string, dest: string): string => {
      const what = name ? `Profile ${name}` : 'The unnamed keys and a settings.json';
      return `${what} ${name ? 'needs' : 'need'} a name of the new profile: use --as <name> (${dest} is not one rein accepts).`;
    },
    ignored: (name: string): string => `Not copied: ${name}.`,
    broken: (name: string, keys: string[]): string => `Profile ${name} is not copied: ${keys.join(', ')} missing or not accepted.`,
    importRow: (name: string, origin: string, hasKey: boolean): string => `profile ${name}: ${origin}, key ${hasKey ? 'set' : 'missing'}`,
    outsideRepository: 'The file is not in a git repository, so nothing checks that it is yours: this question is the defense.',
    qImport: (origins: string[]): string => `These profiles apply in all your projects and send their code to ${origins.join(', ')}. Copy them into your user file?`,
    notImported: 'Nothing was copied.',
    qOverwrite: (name: string, oldOrigin: string, newOrigin: string, changed: boolean): string =>
      `Overwrite ${name}? It goes to ${oldOrigin} now, and the copy goes to ${newOrigin}.${changed ? ' The key and the code of all your projects go to the new address.' : ''}`,
    skipped: (name: string): string => `Profile ${name} kept as it was.`,
    imported: (name: string, file: string): string => `Profile ${name} copied into ${file}.`,
    deleteWarning: 'A delete does not erase the file from the disk or from git history: a key that was ever committed or shared must be replaced at the gateway.',
    settingsKept: (file: string): string => `${file} is a settings file, so rein does not edit or delete it.`,
    /** With what was not copied, which stays in the file: the names, and the lines rein could not read. */
    qDeleteSource: (file: string, names: string[], lines: number[]): string =>
      (names.length + lines.length ? `Take only the copied lines out of ${file}? These were not copied and stay: ${firstOf([...names, ...lines.map((n) => 'line ' + n)])}.` : `Delete ${file}?`),
    cleaned: (file: string, result: string): string =>
      ({ deleted: `${file} deleted.`, trimmed: `The copied lines are out of ${file}.`, changed: `${file} changed since it was read, or is not the same file, so rein left it alone.`, gone: `${file} is already gone.` } as Record<string, string>)[result] ?? `${file}: ${result}`,
    usage: [
      'rein profile list                        profiles, their address and where they are',
      'rein profile add [name] [--url ...] [--opus|--sonnet|--haiku|--fable m] [--default family] [--tool-search on|off] [--key-mode helper|token] [--in user|project]',
      '                      [--api anthropic|openai] [--thinking on|off]   (openai: through rein\'s translator; --thinking and no --key-mode)',
      '                                         asks what the flags do not say, the key in a hidden field (needs a terminal)',
      'rein profile edit <name> [same flags]    changes what the flags name; with none, in a terminal, asks',
      'rein profile key <name>                  replaces the key (hidden field)',
      'rein profile remove <name>               removes the profile\'s lines (asks)',
      'rein profile use <name>                  this project\'s sessions use it',
      'rein profile use --none                  this project\'s sessions use no saved profile; says the account they go back to',
      'rein profile import <file> [--name p] [--as n] [--overwrite]',
      '                                         copies profiles of a .env or settings.json into your user file (asks)',
      'rein profile test <name>                 one tiny request for each model name, to learn whether the gateway accepts it',
    ],
  },
  /** The menu's screens for profiles (ADR 0018, section 11). */
  profileMenu: {
    same: (command: string): string => `Same on the command line: ${command}`,
    title: 'Profiles',
    newProfile: 'New profile',
    importFrom: 'Import from a .env',
    what: (name: string): string => `What to do with ${name}?`,
    edit: 'Edit',
    use: 'Use in this project',
    useNone: (name: string): string => `Stop using a profile in this project (now: ${name})`,
    inUse: 'used in this project',
    test: 'Test the models now',
    remove: 'Remove',
    whichFile: 'Which file?',
    typePath: 'A path I type',
    pathQ: 'Path of the file (.env, .env.local or a settings.json)',
    pathEmpty: 'A path is needed.',
    whichProfiles: 'Which profiles?',
    unnamed: 'the unnamed keys',
    nameFor: (name: string): string => `Name of ${name} in your user file (lowercase letters, digits and hyphens)`,
    /** The Profile step of a solo session and the profile steps of a team. */
    session: 'Which profile for this session?',
    sessionNone: 'No profile: my own account',
    teamDefault: 'Default profile of the team',
    teamNone: 'No profile: the account of each session as today',
    members: 'Profiles of the members',
    memberLine: (persona: string): string => `Profile of ${persona}`,
    sameAsTeam: 'same as the team',
    newMember: 'Profile of the new member',
    sameAsTeamHint: (name: string): string => `profile ${name}`,
    changeProfiles: 'Change the profiles',
    profilesState: (summary: string): string => `Profiles: ${summary}`,
    noProfilesState: 'no profile',
  },
  envProfile: {
    notes: {
      tracked: (n) => `${n.file} is in git. A key there goes to everybody who clones. Run \`git rm --cached ${n.detail}\`, put the profile in \`.env.local\` or in your user file. rein does not use it.`,
      'git-unknown': (n) => `rein cannot tell whether git tracks ${n.file} (${n.detail ?? 'no answer'}), so it does not use it.`,
      'not-owner': (n) => `${n.file} belongs to another user, so rein does not use it.`,
      'others-write': (n) => `${n.file} can be written by other users, so rein does not use it. Run \`${n.detail}\`.`,
      'user-outside-home': (n) => `${n.file} is outside your user folder, where rein cannot tell who can change it, so rein does not use it. It says where your key goes: keep it in your user folder.`,
      'outside-home': (n) => `rein cannot tell who can read or change ${n.file}: it is outside your user folder. Keep the key in your own file, profiles.env.`,
      syntax: (n) => `${n.file}, line ${n.line}: not a NAME=value line (${n.detail}).`,
      'not-ignored': (n) => `git does not ignore ${n.file}. Add the line ${n.detail} to .git/info/exclude (it stays on your machine and touches no tracked file).`,
      'no-git': (n) => `${n.file} is not in a git repository, so nothing ignores it and nothing says whether somebody handed it over.`,
      chmod: (n) => `Other users can read ${n.file}, and it holds a key. Run \`${n.detail}\`.`,
      'unknown-name': (n) => `${n.file}, line ${n.line}: ${n.name} is not a name rein reads. Ignored.`,
      'bad-profile-name': (n) => `${n.file}, line ${n.line}: ${n.name} does not give a profile name (lowercase letters, digits and hyphens; not env, default, gateway, model, tool, config or profile). Ignored.`,
      'config-dir-ignored': (n) => `${n.file}, line ${n.line}: ${n.name} counts only in your user file. Ignored.`,
      shadowed: (n) => `${n.file}, line ${n.line}: ${n.name} is ignored: profile ${n.profile} comes whole from a later file.`,
      'bad-url': (n) => `${n.file}, line ${n.line}: ${n.name} is not an address rein accepts (https, or http only for localhost, 127.0.0.1 and ::1; no user, password, query or fragment).`,
      'bad-key': (n) => `${n.file}, line ${n.line}: ${n.name} must be printable ASCII with no space, up to 4096 characters.`,
      'bad-model': (n) => `${n.file}, line ${n.line}: ${n.name} must have 1 to 128 of letters, digits and . _ : / @ -.`,
      'bad-default': (n) => `${n.file}, line ${n.line}: ${n.name} must be opus, sonnet, haiku or fable.`,
      'bad-tool-search': (n) => `${n.file}, line ${n.line}: ${n.name} must be on or off.`,
      'bad-key-mode': (n) => `${n.file}, line ${n.line}: ${n.name} must be helper or token.`,
      'bad-api': (n) => `${n.file}, line ${n.line}: ${n.name} must be anthropic or openai.`,
      'bad-thinking': (n) => `${n.file}, line ${n.line}: ${n.name} must be on or off.`,
      'thinking-needs-openai': (n) => `${n.file}, line ${n.line}: ${n.name} counts only when the profile has REIN_GATEWAY_API=openai.`,
      'key-mode-with-openai': (n) => `${n.file}, line ${n.line}: ${n.name} is not used with REIN_GATEWAY_API=openai: the key never goes to claude in that mode. Take the line out.`,
      'bad-config-dir': (n) => `${n.file}, line ${n.line}: ${n.name} must be an absolute path.`,
      'no-url': (n) => `Profile ${n.profile} has no ${n.name} (the address).`,
      'no-key': (n) => `Profile ${n.profile} has no ${n.name} in ${n.file}. A profile never takes a key from another file.`,
      'default-without-model': (n) => `${n.file}, line ${n.line}: ${n.name} names a family that has no model name in profile ${n.profile}.`,
    } satisfies Record<NoteCode, (n: Note) => string>,
    skipped: (file: string, why: 'link' | 'not-file' | 'too-big' | 'unreadable'): string =>
      `not read: ${file} (${{ link: 'a symbolic link', 'not-file': 'not a regular file', 'too-big': 'over 64 KB', unreadable: 'cannot be read' }[why]})`,
  },
};

export const profilesPt: typeof profilesEn = {
  profileSession: {
    notice: (host, file, name) => `perfil ${name}: gateway ${host} de ${file}; seu login do claude.ai não é usado.`,
    tokenNotice: 'a chave está no ambiente desta sessão; comandos, hooks e servidores MCP podem lê-la.',
    noBackground: (name, flag, openai) =>
      openai
        ? `O perfil ${name} não pode começar com ${flag}: o tradutor local do rein para quando o rein termina, então a sessão em segundo plano ficaria sem gateway. Comece sem ${flag}; só um perfil no modo helper, com um gateway da API da Anthropic, funciona em segundo plano.`
        : `O perfil ${name} não pode começar com ${flag}: no modo token a chave está só no ambiente, que uma sessão em segundo plano não recebe, ou guarda e passa para outras sessões. Comece sem ${flag}, ou use REIN_KEY_MODE=helper (o padrão), que funciona em segundo plano.`,
    keySet: (file, token) => `chave: definida, lida de ${file}${token ? ' (posta no ambiente do claude como ANTHROPIC_AUTH_TOKEN)' : ''}`,
    willAsk: (file, origin) => `O rein vai perguntar, ao começar, se ${file} pode mandar o código deste projeto para ${origin} (sem terminal para perguntar, ele não inicia).`,
    terminalIgnored: (names) => `${names.join(', ')} neste terminal não é fonte de perfil e é ignorado: os perfis vêm dos arquivos (.env.local, .env e o seu arquivo de usuário).`,
    flagsTogether: '--profile e --no-env não podem ser usados juntos.',
    unknown: (name, known) => `Nenhum perfil chamado ${name} nos arquivos de perfil. Perfis: ${known.join(', ') || '(nenhum)'}.`,
    unknownSaved: (name, known) =>
      `Este projeto usa o perfil ${name}, e nenhum arquivo de perfil o tem. Perfis: ${known.join(', ') || '(nenhum)'}. Escolha outro:\n  rein profile use <nome>\nOu deixe de usar um aqui; isto diz para qual conta as sessões voltam:\n  rein profile use --none`,
    unknownForTeam: (name, known) =>
      `Esta equipe foi configurada para usar o perfil ${name}, e nenhum arquivo de perfil o tem. Perfis: ${known.join(', ') || '(nenhum)'}. Comece a equipe com --profile <nome>, ou com --no-env para nenhum. Ou crie o perfil de novo:\n  rein profile add ${name}`,
    unknownInFile: (name, file, known) =>
      `O REIN_PROFILE de ${file} nomeia o perfil ${name}, e nenhum arquivo de perfil o tem. Perfis: ${known.join(', ') || '(nenhum)'}. Mude essa linha ou tire-a.`,
    unknownForMember: (member, name, known) =>
      `O membro ${member} está configurado para usar o perfil ${name}, e nenhum arquivo de perfil o tem. Perfis: ${known.join(', ') || '(nenhum)'}. Dê outro a ele com --profiles ${member}=<nome>, ou escolha de novo no menu do rein team.`,
    unknownNamed: (name, known) =>
      `Nenhum perfil chamado ${name} nos arquivos de perfil. Perfis: ${known.join(', ') || '(nenhum)'}. Uma equipe fica com o perfil com que começou: para seguir com ele, crie um com o mesmo nome e endereço:\n  rein profile add ${name}`,
    problems: (name, lines) => {
      const listed = lines.map((line) => `  ${line}`).join('\n');
      return `O perfil ${name} não pode ser usado:\n${listed}`;
    },
    syntax: (lines) => {
      const listed = lines.map((line) => `  ${line}`).join('\n');
      return `Um arquivo de perfil tem uma linha inválida, então a sessão não começa:\n${listed}`;
    },
    ownGateway: (name, yours, theirs) =>
      `As suas configurações mandam as sessões para ${yours}, e o perfil ${name} vai para ${theirs}. O rein não escolhe entre dois gateways: tire um deles, ou comece com --no-env.`,
    ownToken: (name, file) =>
      `${file} define ANTHROPIC_AUTH_TOKEN, que trocaria a chave do perfil ${name} (REIN_KEY_MODE=token) ou iria ao gateway dele. Tire-o desse arquivo, ou use REIN_KEY_MODE=helper.`,
    configDirDiffers: (exported, profile) => `CLAUDE_CONFIG_DIR é ${exported} aqui, e o REIN_CONFIG_DIR do perfil é ${profile}. Tire uma das duas.`,
    configDirBad: (dir, why) =>
      `O REIN_CONFIG_DIR ${dir} não é usado: ${{ 'not-owner': 'pertence a outro usuário', 'in-repository': 'está dentro de um repositório git', 'not-folder': 'não é uma pasta' }[why]}.`,
    translatorNotice: 'o gateway deste perfil fala a API da OpenAI: a sessão passa pelo tradutor local do rein, que guarda a chave do gateway e dá ao claude uma só dele.',
    translatorRefused: (reason) =>
      ({
        address: 'o tradutor não iniciou: o endereço do gateway não é um que ele aceite (precisa ser https, ou http nesta máquina).',
        tls: 'o tradutor não iniciou: a verificação de certificados está desligada (NODE_TLS_REJECT_UNAUTHORIZED=0). Tire isso e comece de novo.',
        start: 'o tradutor não iniciou: o rein não conseguiu abrir a porta local dele.',
      })[reason] ?? 'o tradutor não iniciou.',
    thinkingRefused: (name) => `O gateway do perfil ${name} recusou o campo que desliga o raciocínio, então o rein enviou os pedidos sem ele: o modelo decide sozinho se raciocina. Para deixar essa escolha com o servidor:\n  rein profile edit ${name}`,
    translatorNoModel: (name) => `O perfil ${name} fala a API da OpenAI e não nomeia nenhum modelo, então não há modelo para enviar. Acrescente REIN_MODEL_<FAMILIA>=<nome> ao arquivo dele.`,
    question: (name, file, origin, via, api) => {
      const through = api === 'openai' ? ', pelo tradutor do rein' : '';
      return via === 'address'
        ? `${file} manda o código deste projeto para ${origin}${through} (perfil ${name}), e não para o seu login do claude.ai. Esse servidor vê o código e decide os comandos que o agente roda. Seguir?`
        : `${file} escolhe o perfil ${name} do seu arquivo de usuário, que manda o código deste projeto para ${origin}${through}, e não para o seu login do claude.ai. Esse servidor vê o código e decide os comandos que o agente roda. Seguir?`;
    },
    noTerminal: (file, origin) =>
      `${file} mandaria o código deste projeto para ${origin}, e o rein precisa perguntar se segue. Não há terminal para perguntar: rode o rein num terminal uma vez, e a resposta fica guardada.`,
    declined: 'Parei, como você respondeu não. Tire o perfil do arquivo do projeto, ou ponha-o no seu arquivo de usuário.',
    keyRefused: (reason) => `Não consigo ler a chave do perfil: ${reason}`,
    teamConfigDir: (name) =>
      `O perfil ${name} tem uma pasta do Claude Code própria (REIN_CONFIG_DIR), e uma equipe tem uma só pasta para todas as sessões. Use para a equipe um perfil sem ela, ou abra uma sessão solo.`,
    teamNoProfile: 'Esta equipe começou sem perfil, então não usa o que os arquivos .env têm agora: um .env nunca muda uma equipe para outra conta.',
    teamFileProfile: (file) => `${file} nomeia um perfil, e ele é ignorado: nome de perfil nunca vai num arquivo de equipe que vai para o git. Use --profile, ou a sua escolha privada para a equipe.`,
    badProfiles: (entry) => `--profiles recebe persona=perfil ou membro=perfil, separados por vírgula; "${entry}" não é.`,
    unknownProfileTarget: (key, known) => `--profiles cita ${key}, que não é persona nem membro desta equipe. Conhecidos: ${known.join(', ') || '(nenhum)'}.`,
    hostChanged: (name, was, now) =>
      `O perfil ${name} mandava as sessões desta equipe para ${was}, e os arquivos agora dizem ${now}. Se você seguir, a chave do perfil vai para ${now}, e esse servidor decide os comandos que os agentes rodam. Seguir?`,
    hostChangedNoTerminal: (name, was, now) =>
      `O perfil ${name} mandava as sessões desta equipe para ${was}, e os arquivos agora dizem ${now}: a chave iria para ${now}, e o rein precisa perguntar antes. Não há terminal para perguntar, então nada foi iniciado. Rode o comando num terminal.`,
    hostChangedDeclined: (name, was) => `Parei, como você respondeu não: o perfil ${name} fica em ${was} para esta equipe. Ponha o endereço antigo de volta nos arquivos, ou comece uma equipe nova.`,
    memberHostChanged: (name, was, now) =>
      `O perfil ${name} mandava as sessões desta equipe para ${was}, e os arquivos agora dizem ${now}, então o membro não começou. Rode isto num terminal, que pergunta antes de a chave ir para ${now}:\n  rein team resume`,
    contextHostChanged: (name, was, now) =>
      `O perfil ${name} mandava as sessões desta equipe para ${was}, e os arquivos agora dizem ${now}, então a sessão de contexto não abriu. Rode antes isto num terminal, que pergunta antes de a chave ir para ${now}:\n  rein team resume\nDepois rode o comando de novo com --context.`,
  },
  profileCmd: {
    badName: (name) => `${name} não é um nome de perfil: letras minúsculas, dígitos e hífens, e não env, default, gateway, model, tool, config nem profile.`,
    valueWhy: {
      'bad-url': 'não é um endereço que o rein aceita (https, ou http só para localhost, 127.0.0.1 e ::1; sem usuário, senha, query nem fragmento)',
      'bad-key': 'tem de ser ASCII imprimível, sem espaço, até 4096 caracteres',
      'bad-model': 'tem de ter de 1 a 128 de letras, dígitos e . _ : / @ -',
      'bad-default': 'tem de ser opus, sonnet, haiku ou fable',
      'bad-tool-search': 'tem de ser on ou off',
      'bad-key-mode': 'tem de ser helper ou token',
      'bad-api': 'tem de ser anthropic ou openai',
      'bad-thinking': 'tem de ser on ou off',
      'bad-config-dir': 'tem de ser um caminho absoluto',
    },
    badValue: (key, why) => `${key} não é aceito: ${why}.`,
    none: 'nenhum',
    qName: 'Nome do perfil',
    qUrl: 'Endereço do gateway (https://...)',
    qModel: (family) => `Nome do modelo da família ${family} no gateway (vazio: nenhum)`,
    qDefault: 'Qual família é o modelo padrão?',
    qApi: 'Qual API o gateway fala?',
    apiAnthropic: 'Anthropic (/v1/messages): o claude fala direto com o gateway',
    apiOpenai: 'OpenAI (/chat/completions), pelo tradutor do rein: o tipo de um gateway NVIDIA NIM ou vLLM',
    qThinking: 'Pedir ao modelo que raciocine (REIN_THINKING)?',
    thinkingServer: 'como o servidor decidir (o rein não diz nada sobre isso)',
    thinkingOff: 'off (pede ao modelo que não raciocine)',
    thinkingOn: 'on (o modelo raciocina primeiro, e a resposta demora mais)',
    keyModeNeedsAnthropic: 'O modo da chave é para um gateway que fala a API da Anthropic: com a API da OpenAI a chave nunca vai ao claude.',
    thinkingNeedsOpenai: 'O raciocínio é para um gateway que fala a API da OpenAI: use --api openai.',
    qToolSearch: 'Busca de ferramentas (ENABLE_TOOL_SEARCH)?',
    qKeyMode: 'Como a chave chega ao claude?',
    keyModeHelper: 'helper (um script lê o arquivo quando o claude pede; a chave não fica no ambiente)',
    keyModeToken: 'token (posta no ambiente do claude: comandos e hooks podem lê-la)',
    qWhere: 'Onde o perfil é salvo?',
    whereUser: 'seu arquivo de usuário (todos os seus projetos)',
    whereProject: 'este projeto (.env.local)',
    qKey: 'Chave do gateway (oculta)',
    qKeyKeep: 'A chave do perfil',
    keyKeep: 'manter',
    keyReplace: 'trocar',
    keyEmpty: 'A chave não pode ficar vazia.',
    qExclude: 'O git não ignora o .env.local. Pôr /.env.local em .git/info/exclude (só nesta máquina)?',
    excludeRefused: 'O rein não mexeu em .git/info/exclude: ele ou a pasta dele é um link simbólico.',
    summary: ({ name, url, models, family, search, mode, file, fileMode, api, thinking }) => {
      const level = thinking ? ` (raciocínio ${thinking})` : '';
      return [
        `perfil: ${name}`,
        `endereço: ${url}`,
        `API: ${api}${level}`,
        `modelos: ${models.join(', ') || '(nenhum)'}`,
        `modelo padrão: ${family || '(nenhum)'}`,
        `busca de ferramentas: ${search || '(não definida)'}`,
        ...(mode ? [`modo da chave: ${mode}`] : []),
        'chave: definida',
        fileMode ? `arquivo: ${file} (modo ${fileMode})` : `arquivo: ${file}`,
      ];
    },
    qSave: 'Salvar?',
    notSaved: 'Nada foi salvo.',
    saved: (name, file) => `Perfil ${name} salvo em ${file}.`,
    equivalent: (command) => `O mesmo sem as perguntas (a chave é sempre perguntada, num terminal):\n  ${command}`,
    qTest: 'Testar os modelos agora?',
    exists: (name) => `O perfil ${name} já existe. Para mudá-lo:\n  rein profile edit ${name}`,
    noTerminalAdd: 'rein profile add faz perguntas e só funciona num terminal. Nada foi escrito. Edite você mesmo o arquivo de perfis, ou copie um perfil para ele:\n  rein profile import <arquivo>',
    noTerminalKey: 'rein profile key pede a chave num campo oculto e só funciona num terminal. Nada foi escrito.',
    noTerminalRemove: 'rein profile remove pergunta antes de remover e só funciona num terminal. Nada foi removido.',
    noTerminalImport: 'rein profile import pergunta antes de copiar uma chave para o seu arquivo de usuário e só funciona num terminal. Nada foi copiado.',
    defaultNeedsModel: (family) => `O modelo padrão é ${family}, e essa família não tem nome de modelo.`,
    edited: (name, file) => `Perfil ${name} alterado em ${file}.`,
    willAsk: 'O endereço mudou, então o rein pergunta de novo antes da próxima sessão deste projeto mandar código para lá.',
    nothingToChange: 'Nada a alterar: diga o que mudar com --url, --opus, --sonnet, --haiku, --fable, --default, --tool-search ou --key-mode, ou rode num terminal, e o rein pergunta.',
    noTerminalUrl: 'Um endereço novo decide para onde a chave vai, então o rein pergunta antes de mudar, e isso só funciona num terminal. Nada foi alterado.',
    qNewAddress: (name, newOrigin, oldOrigin) => `A chave de ${name} vai para ${newOrigin} (ia para ${oldOrigin || 'nenhum endereço'}), com o código de todo projeto que a usa. Mudar o endereço?`,
    nothingChanged: 'Nada foi alterado.',
    envByHand: 'O perfil sem nome (REIN_GATEWAY_URL e afins) não é mudado por estes comandos: edite o arquivo à mão, ou copie-o:\n  rein profile import <arquivo> --as <nome>',
    keySaved: (name, file) => `A chave do perfil ${name} foi trocada em ${file}.`,
    qRemove: (name, file) => `Remover o perfil ${name} de ${file}? Só as linhas dele saem; o resto do arquivo fica.`,
    inUseBy: (name, projects, teams) =>
      [`O perfil ${name} está em uso. Sem ele, estes não começam até terem outro:`, ...projects.map((folder) => `  projeto ${folder}`), ...teams.map((team) => `  equipe ${team}`)].join('\n'),
    afterRemoval: (name) => `Em cada projeto que o usava, escolha outro perfil, ou nenhum:\n  rein profile use <nome>\n  rein profile use --none\nUma equipe em andamento só segue com ele se você o criar de novo:\n  rein profile add ${name}\nUma equipe salva que o usava pede outro ao começar: --profile <nome>, ou --profiles <membro>=<nome>.`,
    notRemoved: 'Nada foi removido.',
    removed: (name, file) => `Perfil ${name} removido de ${file}.`,
    using: (name) => `As sessões deste projeto usam o perfil ${name}.`,
    usingNone: (account) => 'Este projeto não tem mais perfil salvo.' + (account ? ` As sessões dele usam: ${account}.` : ''),
    account: (label) => `perfil ${label}, dos arquivos de perfil`,
    ownAccount: 'a sua própria conta do Claude Code',
    notInSession: (command) => `A conta de um projeto não muda de dentro de uma sessão. Rode isto no seu terminal:\n  ${command}`,
    sameNameNext: (name, origin) => `O seu arquivo de usuário também tem um perfil ${name}. Sem este, as sessões deste projeto que usam ${name} vão para aquele: ${origin || 'sem endereço'}.`,
    listNone: 'Nenhum perfil. Para criar um:\n  rein profile add\n  rein profile import <arquivo>',
    listRow: (name, origin, where, api) => `${name}  ${origin}  — ${where}  ${api}`,
    hasProblem: 'tem um problema:',
    writeRefused: (why, file) =>
      `O rein não escreveu ${file}: ${({ 'windows-drive': 'ele está num disco do Windows, que não guarda modos de arquivo, então a chave ficaria legível por outros', 'outside-home': 'ele fica fora da sua pasta de usuário, onde o rein não tem como saber quem pode lê-lo ou alterá-lo', 'not-regular': 'é um link ou não é um arquivo comum', 'not-owner': 'pertence a outro usuário', 'others-write': 'outros usuários podem escrever nele', mode: 'o modo dele não é 600 depois da escrita' } as Record<string, string>)[why] ?? why}.`,
    notAccepted: (name, origin) => `O perfil ${name} está num arquivo do projeto e ninguém o aceitou para ${origin} ainda. Comece uma sessão com ele num terminal e responda a pergunta, ou salve de novo:\n  rein profile add`,
    noModels: (name) => `O perfil ${name} não tem nome de modelo para testar.`,
    outcome: (name, family, model, result, status) =>
      ({
        ok: `${family} (${model}): respondeu.`,
        'key-refused': `${family}: o gateway recusou a chave do perfil ${name}.`,
        'model-refused': `${family}: o gateway recusou o modelo ${model} do perfil ${name}. Confira REIN_MODEL_${String(family).toUpperCase()} com a lista do gateway.`,
        'access-denied': `${family}: acesso negado pelo gateway.`,
        redirect: `${family}: o gateway redirecionou o pedido; o rein não segue (a chave sairia do endereço do perfil).`,
        timeout: `${family}: esgotou o tempo.`,
        unexpected: `${family}: o gateway respondeu com o status ${status}.`,
        unreachable: `${family}: não foi possível chegar ao gateway.`,
        'wrong-address-or-model': `${family}: o endereço ou o nome do modelo ${model} está errado.`,
        'not-openai': `${family}: o endereço não parece ser de um gateway OpenAI.`,
        'not-chat': `${family}: o gateway respondeu algo que não é uma resposta de chat-completions.`,
        broken: `${family}: o gateway não terminou a resposta direito.`,
        'no-tool': `${family}: este modelo parece não chamar ferramentas: o Claude Code vai fazer pouco.`,
        'tool-unknown': `${family}: não deu para saber se este modelo chama ferramentas: a resposta chegou antes ao limite de tokens do teste.`,
        'address-refused': `${family}: o endereço do perfil ${name} não é um que o tradutor aceita.`,
        'tls-refused': `${family}: a checagem do certificado está desligada (NODE_TLS_REJECT_UNAUTHORIZED=0), então o rein não envia a chave. Tire a variável e tente de novo.`,
      } as Record<string, string>)[result] ?? `${family}: resultado ${result}`,
    steps: { stream: 'resposta em fluxo', tool: 'chamada de ferramenta' },
    proxyNote: 'Este teste não usa HTTPS_PROXY: um gateway que só se alcança por proxy esgota o tempo aqui e funciona numa sessão.',
    proxyNoteOpenai: 'O rein nunca manda as requisições de um gateway OpenAI por proxy (HTTPS_PROXY não é usado, nem com NODE_USE_ENV_PROXY=1): um gateway que só se alcança por proxy não funciona com este perfil.',
    sourceRefused: (why, file) =>
      `${file} não é usado: ${({ missing: 'não existe', link: 'é um link simbólico', 'not-file': 'não é um arquivo comum', 'too-big': 'passa de 64 KB', unreadable: 'não pode ser lido', 'not-owner': 'pertence a outro usuário', 'others-write': 'outros usuários podem escrever nele', 'not-json': 'não é um JSON válido', tracked: 'o git o rastreia', 'git-unknown': 'o git não sabe dizer se o rastreia' } as Record<string, string>)[why] ?? why}.`,
    notInFile: (name) => `O arquivo não tem um perfil chamado ${name}.`,
    nothingToCopy: (file) => `Nada a copiar de ${file}.`,
    asNeedsOne: '--as dá um nome, e o arquivo tem vários perfis: escolha um com --name.',
    needsAs: (name, dest) => {
      const what = name ? `O perfil ${name}` : 'As chaves sem nome e um settings.json';
      return `${what} ${name ? 'precisa' : 'precisam'} de um nome para o perfil novo: use --as <nome> (${dest} não é um que o rein aceita).`;
    },
    ignored: (name) => `Não copiado: ${name}.`,
    broken: (name, keys) => `O perfil ${name} não foi copiado: ${keys.join(', ')} faltando ou não aceito.`,
    importRow: (name, origin, hasKey) => `perfil ${name}: ${origin}, chave ${hasKey ? 'definida' : 'faltando'}`,
    outsideRepository: 'O arquivo não está num repositório git, então nada confere que ele é seu: esta pergunta é a defesa.',
    qImport: (origins) => `Estes perfis valem em todos os seus projetos e mandam o código deles para ${origins.join(', ')}. Copiá-los para o seu arquivo de usuário?`,
    notImported: 'Nada foi copiado.',
    qOverwrite: (name, oldOrigin, newOrigin, changed) =>
      `Substituir ${name}? Hoje ele aponta para ${oldOrigin}; a cópia aponta para ${newOrigin}.${changed ? ' A chave e o código de todos os seus projetos vão para o endereço novo.' : ''}`,
    skipped: (name) => `Perfil ${name} ficou como estava.`,
    imported: (name, file) => `Perfil ${name} copiado para ${file}.`,
    deleteWarning: 'Apagar não tira o arquivo do disco nem do histórico do git: uma chave que já foi commitada ou compartilhada tem de ser trocada no gateway.',
    settingsKept: (file) => `${file} é um arquivo de configurações, então o rein não o edita nem o apaga.`,
    qDeleteSource: (file, names, lines) =>
      (names.length + lines.length ? `Tirar de ${file} só as linhas copiadas? Estas não foram copiadas e ficam: ${firstOf([...names, ...lines.map((n) => 'linha ' + n)])}.` : `Apagar ${file}?`),
    cleaned: (file, result) =>
      ({ deleted: `${file} apagado.`, trimmed: `As linhas copiadas saíram de ${file}.`, changed: `${file} mudou desde a leitura, ou não é o mesmo arquivo, então o rein não mexeu.`, gone: `${file} já não existe.` } as Record<string, string>)[result] ?? `${file}: resultado ${result}`,
    usage: [
      'rein profile list                        perfis, o endereço e onde estão',
      'rein profile add [nome] [--url ...] [--opus|--sonnet|--haiku|--fable m] [--default família] [--tool-search on|off] [--key-mode helper|token] [--in user|project]',
      '                      [--api anthropic|openai] [--thinking on|off]   (openai: pelo tradutor do rein; --thinking e sem --key-mode)',
      '                                         pergunta o que as opções não dizem, a chave num campo oculto (precisa de um terminal)',
      'rein profile edit <nome> [mesmas opções] muda o que as opções nomeiam; sem nenhuma, num terminal, pergunta',
      'rein profile key <nome>                  troca a chave (campo oculto)',
      'rein profile remove <nome>               remove as linhas do perfil (pergunta)',
      'rein profile use <nome>                  as sessões deste projeto o usam',
      'rein profile use --none                  as sessões deste projeto não usam perfil salvo; diz para qual conta voltam',
      'rein profile import <arquivo> [--name p] [--as n] [--overwrite]',
      '                                         copia perfis de um .env ou settings.json para o seu arquivo de usuário (pergunta)',
      'rein profile test <nome>                 um pedido mínimo por nome de modelo, para saber se o gateway o aceita',
    ],
  },
  profileMenu: {
    same: (command: string): string => `O mesmo na linha de comando: ${command}`,
    title: 'Perfis',
    newProfile: 'Perfil novo',
    importFrom: 'Importar de um .env',
    what: (name: string): string => `O que fazer com ${name}?`,
    edit: 'Editar',
    use: 'Usar neste projeto',
    useNone: (name: string): string => `Deixar de usar perfil neste projeto (agora: ${name})`,
    inUse: 'usado neste projeto',
    test: 'Testar os modelos agora',
    remove: 'Remover',
    whichFile: 'Qual arquivo?',
    typePath: 'Um caminho que eu digito',
    pathQ: 'Caminho do arquivo (.env, .env.local ou um settings.json)',
    pathEmpty: 'Falta o caminho.',
    whichProfiles: 'Quais perfis?',
    unnamed: 'as chaves sem nome',
    nameFor: (name: string): string => `Nome de ${name} no seu arquivo de usuário (letras minúsculas, dígitos e hífens)`,
    session: 'Qual perfil para esta sessão?',
    sessionNone: 'Sem perfil: a minha própria conta',
    teamDefault: 'Perfil padrão da equipe',
    teamNone: 'Sem perfil: a conta de cada sessão como hoje',
    members: 'Perfis dos membros',
    memberLine: (persona: string): string => `Perfil de ${persona}`,
    sameAsTeam: 'igual ao da equipe',
    newMember: 'Perfil do membro novo',
    sameAsTeamHint: (name: string): string => `perfil ${name}`,
    changeProfiles: 'Mudar os perfis',
    profilesState: (summary: string): string => `Perfis: ${summary}`,
    noProfilesState: 'nenhum perfil',
  },
  envProfile: {
    notes: {
      tracked: (n) => `${n.file} está no git. Uma chave ali vai para todo mundo que clonar. Rode \`git rm --cached ${n.detail}\` e ponha o perfil no \`.env.local\` ou no seu arquivo de usuário. O rein não usa este arquivo.`,
      'git-unknown': (n) => `O rein não consegue dizer se o git rastreia ${n.file} (${n.detail ?? 'sem resposta'}), então não usa este arquivo.`,
      'not-owner': (n) => `${n.file} é de outro usuário, então o rein não o usa.`,
      'others-write': (n) => `Outros usuários podem escrever em ${n.file}, então o rein não o usa. Rode \`${n.detail}\`.`,
      'user-outside-home': (n) => `${n.file} fica fora da sua pasta de usuário, onde o rein não tem como saber quem pode alterá-lo, então o rein não o usa. Ele diz para onde a sua chave vai: deixe-o dentro da sua pasta de usuário.`,
      'outside-home': (n) => `O rein não tem como saber quem pode ler ou alterar ${n.file}: ele fica fora da sua pasta de usuário. Deixe a chave no seu próprio arquivo, o profiles.env.`,
      syntax: (n) => `${n.file}, linha ${n.line}: não é uma linha NOME=valor (${n.detail}).`,
      'not-ignored': (n) => `O git não ignora ${n.file}. Ponha a linha ${n.detail} em .git/info/exclude (fica só na sua máquina e não mexe em arquivo rastreado).`,
      'no-git': (n) => `${n.file} não está num repositório git, então nada o ignora e nada diz se alguém o entregou a você.`,
      chmod: (n) => `Outros usuários podem ler ${n.file}, e ele tem uma chave. Rode \`${n.detail}\`.`,
      'unknown-name': (n) => `${n.file}, linha ${n.line}: ${n.name} não é um nome que o rein lê. Ignorado.`,
      'bad-profile-name': (n) => `${n.file}, linha ${n.line}: ${n.name} não dá um nome de perfil (letras minúsculas, dígitos e hífens; nada de env, default, gateway, model, tool, config ou profile). Ignorado.`,
      'config-dir-ignored': (n) => `${n.file}, linha ${n.line}: ${n.name} vale só no seu arquivo de usuário. Ignorado.`,
      shadowed: (n) => `${n.file}, linha ${n.line}: ${n.name} é ignorado: o perfil ${n.profile} vem inteiro de um arquivo lido depois deste.`,
      'bad-url': (n) => `${n.file}, linha ${n.line}: ${n.name} não é um endereço que o rein aceita (https, ou http só para localhost, 127.0.0.1 e ::1; sem usuário, senha, query ou fragmento).`,
      'bad-key': (n) => `${n.file}, linha ${n.line}: ${n.name} deve ser ASCII imprimível sem espaço, até 4096 caracteres.`,
      'bad-model': (n) => `${n.file}, linha ${n.line}: ${n.name} deve ter de 1 a 128 de letras, dígitos e . _ : / @ -.`,
      'bad-default': (n) => `${n.file}, linha ${n.line}: ${n.name} deve ser opus, sonnet, haiku ou fable.`,
      'bad-tool-search': (n) => `${n.file}, linha ${n.line}: ${n.name} deve ser on ou off.`,
      'bad-key-mode': (n) => `${n.file}, linha ${n.line}: ${n.name} deve ser helper ou token.`,
      'bad-api': (n) => `${n.file}, linha ${n.line}: ${n.name} deve ser anthropic ou openai.`,
      'bad-thinking': (n) => `${n.file}, linha ${n.line}: ${n.name} deve ser on ou off.`,
      'thinking-needs-openai': (n) => `${n.file}, linha ${n.line}: ${n.name} só vale quando o perfil tem REIN_GATEWAY_API=openai.`,
      'key-mode-with-openai': (n) => `${n.file}, linha ${n.line}: ${n.name} não é usado com REIN_GATEWAY_API=openai: nesse modo a chave nunca vai ao claude. Tire a linha.`,
      'bad-config-dir': (n) => `${n.file}, linha ${n.line}: ${n.name} deve ser um caminho absoluto.`,
      'no-url': (n) => `O perfil ${n.profile} não tem ${n.name} (o endereço).`,
      'no-key': (n) => `O perfil ${n.profile} não tem ${n.name} em ${n.file}. Um perfil nunca pega a chave de outro arquivo.`,
      'default-without-model': (n) => `${n.file}, linha ${n.line}: ${n.name} nomeia uma família sem nome de modelo no perfil ${n.profile}.`,
    },
    skipped: (file, why) =>
      `não lido: ${file} (${{ link: 'um link simbólico', 'not-file': 'não é um arquivo comum', 'too-big': 'passa de 64 KB', unreadable: 'não dá para ler' }[why]})`,
  },
};
