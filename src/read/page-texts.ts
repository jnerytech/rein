/**
 * The words of the page of `rein read` (ADR 0031), in both languages. They are here and not in `src/texts/`, which every
 * command loads. The names under `player` are what `player/player.js` reads.
 */
import type { LeftOut, ReadGroup, ReadLang } from './page.js';

export interface PageTexts {
  title: (project: string) => string;
  made: (when: string) => string;
  documents: string;
  groups: Record<ReadGroup, string>;
  empty: string;
  leftOut: (count: number) => string;
  why: Record<LeftOut['why'], string>;
  controls: string;
  previous: string;
  repeat: string;
  next: string;
  speed: string;
  mode: string;
  modes: { listen: string; echo: string; along: string };
  settings: string;
  voices: Record<ReadLang, string>;
  code: string;
  codes: { announce: string; lines: string; skip: string };
  textLang: string;
  langs: Record<ReadLang, string>;
  onlineNotice: string;
  onlineYes: string;
  onlineNo: string;
  keys: string;
  player: {
    play: string;
    pause: string;
    reading: string;
    yourTurn: string;
    along: string;
    paused: string;
    end: string;
    online: string;
    noVoice: string;
    onlyOnline: string;
    pickVoice: string;
    failed: string;
  };
}

const en: PageTexts = {
  title: (project) => `${project}: documents`,
  made: (when) => `Made by rein on ${when}. It holds the notes of the project: keep copies of it where only you can read them.`,
  documents: 'Documents',
  groups: { specs: 'Specs', research: 'Research', notes: 'Notes', facts: 'Facts, accepted here or not', boards: 'Task boards', adrs: 'Decisions' },
  empty: 'This project has no documents yet.',
  leftOut: (count) => `Left out: ${count}`,
  why: { key: 'has what looks like a key', size: 'too large', count: 'over the limit of the page', unreadable: 'could not be read' },
  controls: 'Read aloud',
  previous: 'Previous sentence',
  repeat: 'Repeat sentence',
  next: 'Next sentence',
  speed: 'Speed',
  mode: 'Mode',
  modes: { listen: 'Listen', echo: 'Listen, then repeat', along: 'Speak along, 3 times' },
  settings: 'Voice and code',
  voices: { en: 'Voice for English', 'pt-BR': 'Voice for Portuguese' },
  code: 'Code',
  codes: { announce: 'Say what it is', lines: 'Read line by line, where possible', skip: 'Skip' },
  textLang: 'Language of this document',
  langs: { en: 'English', 'pt-BR': 'Portuguese' },
  onlineNotice: 'This voice is online: your browser may send the text you hear to the maker of the voice.',
  onlineYes: 'Use it',
  onlineNo: 'Keep the other',
  keys: 'Click a sentence to start there. With a button of the player in focus, the left and right arrows change the sentence and R repeats it.',
  player: {
    play: 'Listen',
    pause: 'Pause',
    reading: 'Reading',
    yourTurn: 'Your turn: repeat the sentence',
    along: 'Speak along: {n} of 3',
    paused: 'Paused. It goes on from the start of the sentence.',
    end: 'End of the document.',
    online: 'online',
    noVoice: 'This browser has no voice, so the page is only to read. Try another browser, or the same page on a phone.',
    onlyOnline: 'Every voice here for this language is online. Pick one under "Voice and code" to listen.',
    pickVoice: 'none picked',
    failed: 'The voice stopped with an error. Try again, or pick another voice.',
  },
};

const ptBR: PageTexts = {
  title: (project) => `${project}: documentos`,
  made: (when) => `Feita pelo rein em ${when}. Ela tem as notas do projeto: guarde cópias só onde ninguém mais possa ler.`,
  documents: 'Documentos',
  groups: { specs: 'Especificações', research: 'Pesquisas', notes: 'Notas', facts: 'Fatos, aceitos aqui ou não', boards: 'Quadros de tarefas', adrs: 'Decisões' },
  empty: 'Este projeto ainda não tem documentos.',
  leftOut: (count) => `Ficaram de fora: ${count}`,
  why: { key: 'tem algo que parece uma chave', size: 'grande demais', count: 'passou do limite da página', unreadable: 'não deu para ler' },
  controls: 'Leitura em voz alta',
  previous: 'Frase anterior',
  repeat: 'Repetir a frase',
  next: 'Próxima frase',
  speed: 'Velocidade',
  mode: 'Modo',
  modes: { listen: 'Ouvir', echo: 'Ouvir e depois repetir', along: 'Falar junto, 3 vezes' },
  settings: 'Voz e código',
  voices: { en: 'Voz para inglês', 'pt-BR': 'Voz para português' },
  code: 'Código',
  codes: { announce: 'Dizer o que é', lines: 'Ler linha por linha, quando der', skip: 'Pular' },
  textLang: 'Língua deste documento',
  langs: { en: 'Inglês', 'pt-BR': 'Português' },
  onlineNotice: 'Esta voz é on-line: o navegador pode mandar o texto que você ouve para quem fez a voz.',
  onlineYes: 'Usar',
  onlineNo: 'Ficar com a outra',
  keys: 'Clique numa frase para começar dali. Com um botão do leitor em foco, as setas para a esquerda e a direita mudam a frase e R repete.',
  player: {
    play: 'Ouvir',
    pause: 'Pausar',
    reading: 'Lendo',
    yourTurn: 'Sua vez: repita a frase',
    along: 'Fale junto: {n} de 3',
    paused: 'Em pausa. Continua do começo da frase.',
    end: 'Fim do documento.',
    online: 'on-line',
    noVoice: 'Este navegador não tem voz, então a página serve só para ler. Tente outro navegador, ou a mesma página no celular.',
    onlyOnline: 'Todas as vozes daqui para esta língua são on-line. Escolha uma em "Voz e código" para ouvir.',
    pickVoice: 'nenhuma escolhida',
    failed: 'A voz parou com um erro. Tente de novo ou escolha outra voz.',
  },
};

export const pageTexts = (lang: ReadLang): PageTexts => (lang === 'en' ? en : ptBR);
