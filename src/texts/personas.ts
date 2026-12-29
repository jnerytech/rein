/** Personas: their layers, what each built-in one does, and a new one, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

export const personasEn = {
  /** A persona's layer, after its name; built-ins have none. */
  personaSource: { 'built-in': '', user: ' (user)', private: ' (private)', project: ' (project)' },
  /** The last line of `rein --list`: the curator is in no list of members (ADR 0026, note of 2026-12-28). */
  curatorLine: (own: boolean): string => `rein also runs memory-curator by itself, to look after the project's memory${own ? ' (your version)' : ''}. It is no member and no session of yours.`,
  /** What a built-in persona does, in the menu and in `rein --list`: interface text, since the persona files are English (ADR 0016). */
  personaDescriptions: {
    '3d-artist': '3D artist - models, UVs, scenes, renders, CAD parts and print files, measured and exported ready to use',
    architect: 'Software architect - designs before coding, weighs trade-offs, records decisions as ADRs',
    debugger: 'Debugger - finds the root cause with evidence before fixing, then proves the fix with a regression test',
    'audio-designer': 'Audio designer - sound effects, adaptive music, mixing, audio integration and licences',
    developer: 'Developer - implements features and fixes end to end, with tests, in the project\'s own style',
    devops: 'DevOps - builds, CI/CD, containers and infrastructure as code; reproducible, reviewable, reversible changes',
    'gameplay-developer': 'Gameplay developer - mechanics, physics, player control, camera and gameplay scenes, proven in the running game',
    'game-designer': 'Game designer - decides rules, core loop, balance, levels and scope, and keeps the design document',
    lead: 'Lead - runs a rein team: plans, delegates and decides, leaves product code to members; knows rein inside out',
    'persona-creator': 'Persona creator - interviews you and writes a new rein persona with rein\'s proven structure',
    pm: 'Product manager - turns requests into a clear problem, scope, acceptance criteria and small tasks',
    researcher: 'Researcher - answers questions with cited evidence from code, docs and the web, using parallel subagents',
    reviewer: 'Code reviewer - finds real bugs, security issues and regressions, each with evidence and a fix',
    security: 'Security engineer - finds exploitable vulnerabilities with evidence and fixes the whole class of bug',
    'technical-artist': 'Technical artist - visual direction, shaders, particles, animation, game UI and the asset pipeline',
    'tech-writer': 'Technical writer - writes READMEs, guides, API docs and changelogs that are accurate and easy to follow',
    tester: 'Tester - designs and runs tests that catch real bugs; reports failures with minimal reproductions',
  },
  /** Appended to a built-in persona that has a complement in a layer (ADR 0017, section 8). */
  personaContext: (lines: number): string => ` (+ complement, ${lines} line${lines === 1 ? '' : 's'})`,
  /** The mark in `rein --list`: short, so a narrow terminal still shows it. */
  personaContextShort: (lines: number): string => `+complement ${lines}`,
  /** The guided session that creates a persona. */
  newPersona: {
    place: 'Where does the new persona live?',
    repo: 'This project, shared',
    repoHint: 'in .rein/personas; the repository shares it only if git tracks .rein/ (by default git ignores it)',
    project: 'This project, only yours',
    projectHint: 'kept in your rein settings, for this project only',
    user: 'Yours',
    userHint: 'in every project, in your rein settings',
    name: 'Name of the persona (empty: choose it with Claude)',
  },
};

export const personasPt: typeof personasEn = {
  personaSource: { 'built-in': '', user: ' (sua)', private: ' (privada)', project: ' (projeto)' },
  curatorLine: (own) => `O rein também roda o memory-curator sozinho, para cuidar da memória do projeto${own ? ' (a sua versão)' : ''}. Ele não é membro nem sessão sua.`,
  personaDescriptions: {
    '3d-artist': 'Artista 3D - modelos, UVs, cenas, renders, peças CAD e arquivos de impressão, medidos e exportados prontos para uso',
    architect: 'Arquiteto de software - desenha antes de codar, pesa trade-offs, registra decisões em ADRs',
    debugger: 'Depurador - acha a causa raiz com evidência antes de corrigir e prova a correção com teste de regressão',
    'audio-designer': 'Designer de áudio - efeitos sonoros, música adaptativa, mixagem, integração de áudio e licenças',
    developer: 'Desenvolvedor - implementa funcionalidades e correções de ponta a ponta, com testes, no estilo do projeto',
    devops: 'DevOps - build, CI/CD, containers e infraestrutura como código; mudanças reproduzíveis, revisáveis e reversíveis',
    'gameplay-developer': 'Desenvolvedor de gameplay - mecânicas, física, controle do jogador, câmera e cenas de gameplay, provados no jogo rodando',
    'game-designer': 'Game designer - decide regras, loop principal, balanceamento, fases e escopo e mantém o documento de design',
    lead: 'Líder - conduz uma equipe do rein: planeja, delega e decide, deixa o código do produto aos membros; conhece o rein por dentro',
    'persona-creator': 'Criador de personas - entrevista você e escreve uma persona do rein com a estrutura comprovada do rein',
    pm: 'Gerente de produto - transforma pedidos em problema, escopo, critérios de aceite e tarefas pequenas',
    researcher: 'Pesquisador - responde perguntas com evidência citada do código, de docs e da web, com subagentes em paralelo',
    reviewer: 'Revisor de código - acha bugs reais, falhas de segurança e regressões, cada um com evidência e correção',
    security: 'Segurança - encontra vulnerabilidades exploráveis com evidência e corrige a classe inteira do bug',
    'technical-artist': 'Artista técnico - direção visual, shaders, partículas, animação, interface do jogo e pipeline de assets',
    'tech-writer': 'Redator técnico - escreve READMEs, guias, docs de API e changelogs precisos e fáceis de seguir',
    tester: 'Testador - projeta e roda testes que pegam bugs reais; reporta falhas com reprodução mínima',
  },
  personaContextShort: (lines) => `+complemento ${lines}`,
  personaContext: (lines) => ` (+ complemento, ${lines} ${lines === 1 ? 'linha' : 'linhas'})`,
  newPersona: {
    place: 'Onde fica a persona nova?',
    repo: 'Este projeto, compartilhada',
    repoHint: 'em .rein/personas; o repositório só a compartilha se o git versionar o .rein/ (por padrão o git o ignora)',
    project: 'Este projeto, só sua',
    projectHint: 'nas suas configurações do rein, só para este projeto',
    user: 'Sua',
    userHint: 'em todos os projetos, nas suas configurações do rein',
    name: 'Nome da persona (vazio: escolher com o Claude)',
  },
};
