/**
 * The diagrams of the docs, drawn here because npm shows no Mermaid. The one of a team says what its workflow block
 * (blocks/en/team-workflow.md) and docs/en/worktrees.md say; the one of a member on opencode says what
 * docs/en/opencode.md and ADR 0021 say. Keep them in step.
 */
const WORDS = {
  en: {
    title: 'How a team works: you talk to the lead; a developer works in its own git worktree, a reviewer checks the commit, and devops merges it',
    you: ['You'],
    ask: 'what you want',
    report: 'report, questions',
    lead: ['Lead', 'your terminal', 'plans, delegates, decides'],
    developer: ['developer', 'its own git worktree', 'builds, tests, commits'],
    reviewer: ['reviewer', 'your checkout', 'reads the diff'],
    devops: ['devops', 'your checkout', 'merges and runs checks'],
    task: '1  task',
    ready: '2  ready',
    verified: '3  verified',
    integrate: '4  integrate',
    commits: 'commits',
    branch: ["developer's branch"],
    merge: '5  merge',
    main: ['your branch (main)'],
  },
  'pt-BR': {
    title: 'Como uma equipe funciona: você fala com a líder; um developer trabalha na própria git worktree, um reviewer confere o commit e o devops faz o merge',
    you: ['Você'],
    ask: 'o que você quer',
    report: 'relato, perguntas',
    lead: ['Líder', 'o seu terminal', 'planeja, delega, decide'],
    developer: ['developer', 'git worktree própria', 'faz, testa, commita'],
    reviewer: ['reviewer', 'o seu checkout', 'lê o diff'],
    devops: ['devops', 'o seu checkout', 'faz o merge e checa'],
    task: '1  tarefa',
    ready: '2  pronto',
    verified: '3  verificado',
    integrate: '4  integre',
    commits: 'commits',
    branch: ['branch do developer'],
    merge: '5  merge',
    main: ['o seu branch (main)'],
  },
};

const OPENCODE = {
  en: {
    title: 'What a member on opencode reaches, on Linux and WSL: the internet through a proxy of rein, not this computer, your local network or your logins. Its work comes back as a branch.',
    member: ['member on opencode', 'a repository and a network of its own', "reads the project's files, .env too"],
    proxy: ['proxy of rein', 'the one way out'],
    internet: ['the internet', "the model's provider receives", 'code, context and messages'],
    project: ['your project', 'its work, as a branch'],
    closed: ['out of reach', 'this computer, your local network', 'your logins'],
    refused: 'refused',
    branch: 'commits',
    note: 'On Linux and WSL. It keeps one login, the provider key you typed. Without this isolation, rein only stops mistakes.',
  },
  'pt-BR': {
    title: 'O que um membro no opencode alcança, no Linux e no WSL: a internet por um proxy do rein, e não este computador, a sua rede local ou os seus logins. O trabalho volta como uma branch.',
    member: ['membro no opencode', 'repositório e rede próprios', 'lê os arquivos do projeto, .env também'],
    proxy: ['proxy do rein', 'a única saída'],
    internet: ['a internet', 'o provedor do modelo recebe', 'código, contexto e mensagens'],
    project: ['o seu projeto', 'o trabalho, como branch'],
    closed: ['fora do alcance', 'este computador, a sua rede local', 'os seus logins'],
    refused: 'recusado',
    branch: 'commits',
    note: 'No Linux e no WSL. Ele fica com um login, a chave que você digitou. Sem esse isolamento, o rein só barra enganos.',
  },
};

const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function box(x, y, width, height, [name, ...rest], accent) {
  const center = x + width / 2;
  const top = y + height / 2 - (rest.length * 18) / 2 + 5;
  const lines = rest.map((line, i) => `<text x="${center}" y="${top + 19 * (i + 1)}" fill="#aab0bd" font-size="13">${escape(line)}</text>`);
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="#22252d" stroke="${accent}" stroke-width="1.5"/><text x="${center}" y="${top}" fill="#f0f1f4" font-weight="bold">${escape(name)}</text>${lines.join('')}`;
}

const arrow = (path) => `<path d="${path}" fill="none" stroke="#8b92a1" stroke-width="1.5" marker-end="url(#tip)"/>`;

const label = (x, y, text) =>
  `<rect x="${x - text.length * 3.6 - 4}" y="${y - 12}" width="${text.length * 7.2 + 8}" height="17" rx="3" fill="#16181d"/><text x="${x}" y="${y}" fill="#e6c365" font-size="12">${escape(text)}</text>`;

/** A diagram in its dark card, so it reads on a light and on a dark page; `title` is its alt text. */
function drawing(width, height, title, content) {
  const tip = '<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8b92a1"/></marker></defs>';
  const card = `<rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="10" fill="#16181d" stroke="#4a4f5c"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(title)}" font-family="system-ui,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif" font-size="15" text-anchor="middle"><title>${escape(title)}</title>${tip}${card}${content}</svg>\n`;
}

export function diagram(lang) {
  const w = WORDS[lang];
  const parts = [
    arrow('M160 48H308'),
    arrow('M310 80H162'),
    arrow('M352 112L150 200'),
    arrow('M240 250H318'),
    arrow('M430 200V114'),
    arrow('M508 112L710 200'),
    arrow('M130 292V348'),
    arrow('M240 373H608'),
    arrow('M725 292V348'),
    box(30, 34, 130, 60, w.you, '#8b92a1'),
    box(310, 24, 240, 88, w.lead, '#29b8db'),
    box(20, 202, 220, 90, w.developer, '#23d18b'),
    box(320, 202, 220, 90, w.reviewer, '#d670d6'),
    box(610, 202, 230, 90, w.devops, '#3b8eea'),
    box(20, 350, 220, 46, w.branch, '#23d18b'),
    box(610, 350, 230, 46, w.main, '#e5e510'),
    label(235, 40, w.ask),
    label(235, 98, w.report),
    label(246, 154, w.task),
    label(280, 240, w.ready),
    label(430, 160, w.verified),
    label(612, 154, w.integrate),
    label(130, 324, w.commits),
    label(430, 377, w.merge),
  ];
  return drawing(860, 430, w.title, parts.join(''));
}

export function opencodeDiagram(lang) {
  const w = OPENCODE[lang];
  const parts = [
    arrow('M310 78H368'),
    arrow('M530 78H588'),
    '<path d="M165 130V206" fill="none" stroke="#f14c4c" stroke-width="1.5" stroke-dasharray="5 5"/>',
    arrow('M310 118L608 232'),
    box(20, 26, 290, 104, w.member, '#23d18b'),
    box(370, 44, 160, 68, w.proxy, '#29b8db'),
    box(590, 26, 250, 104, w.internet, '#d670d6'),
    box(20, 208, 290, 84, w.closed, '#f14c4c'),
    box(610, 208, 230, 62, w.project, '#e5e510'),
    label(165, 172, `\u2715 ${w.refused}`),
    label(462, 180, w.branch),
    `<text x="430" y="322" fill="#aab0bd" font-size="13">${escape(w.note)}</text>`,
  ];
  return drawing(860, 342, w.title, parts.join(''));
}
