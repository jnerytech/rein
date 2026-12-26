/**
 * The diagram of how a team works, drawn here because npm shows no Mermaid. It says what the team's workflow block
 * (blocks/en/team-workflow.md) and docs/en/worktrees.md say: keep the three in step.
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
    title: 'Como um time funciona: você fala com a líder; um developer trabalha na própria git worktree, um reviewer confere o commit e o devops faz o merge',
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

export function diagram(lang) {
  const w = WORDS[lang];
  const parts = [
    '<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8b92a1"/></marker></defs>',
    '<rect x=".5" y=".5" width="859" height="429" rx="10" fill="#16181d" stroke="#4a4f5c"/>',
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
  return `<svg xmlns="http://www.w3.org/2000/svg" width="860" height="430" viewBox="0 0 860 430" role="img" aria-label="${escape(w.title)}" font-family="system-ui,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif" font-size="15" text-anchor="middle"><title>${escape(w.title)}</title>${parts.join('')}</svg>\n`;
}
