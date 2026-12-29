/**
 * The words of the page of `rein read` (ADR 0031), in both languages. They are here and not in `src/texts/`, which every
 * command loads. The names under `player` are what `player/player.js` reads.
 */
import type { LeftOut, ReadDocument, ReadGroup, ReadLang } from './page.js';

export interface PageTexts {
  title: (project: string) => string;
  made: (when: string) => string;
  documents: string;
  groups: Record<ReadGroup, string>;
  empty: string;
  /** Above a reading copy, and above its original. */
  translated: string;
  toOriginal: string;
  original: string;
  toCopy: string;
  english: Record<NonNullable<ReadDocument['english']>, string>;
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

/** The words of one language. Both stand side by side in each entry, so a change to one shows the other. */
export function pageTexts(lang: ReadLang): PageTexts {
  const say = (en: string, ptBR: string): string => (lang === 'en' ? en : ptBR);
  return {
    title: (project) => say(`${project}: documents`, `${project}: documentos`),
    made: (when) => say(
      `Made by rein on ${when}. It holds the notes of the project: keep copies of it where only you can read them.`,
      `Feita pelo rein em ${when}. Ela tem as notas do projeto: guarde cópias só onde ninguém mais possa ler.`,
    ),
    documents: say('Documents', 'Documentos'),
    groups: {
      specs: say('Specs', 'Especificações'),
      research: say('Research', 'Pesquisas'),
      notes: say('Notes', 'Notas'),
      facts: say('Facts, accepted here or not', 'Fatos, aceitos aqui ou não'),
      instructions: say('Instructions of the sessions', 'Instruções das sessões'),
      boards: say('Task boards', 'Quadros de tarefas'),
      adrs: say('Decisions', 'Decisões'),
    },
    empty: say('This project has no documents yet.', 'Este projeto ainda não tem documentos.'),
    translated: say(
      'Translated by a model, so it may be wrong. The agents read the original.',
      'Traduzido por um modelo, então pode ter erro. Os agentes leem o original.',
    ),
    toOriginal: say('See the original', 'Ver o original'),
    original: say('The original.', 'O original.'),
    toCopy: say('See the translation', 'Ver a tradução'),
    english: {
      new: say('English: not translated yet.', 'Em inglês: ainda não traduzido.'),
      changed: say('English: changed since the translation.', 'Em inglês: mudou depois da tradução.'),
    },
    leftOut: (count) => say(`Left out: ${count}`, `Ficaram de fora: ${count}`),
    why: {
      key: say('has what looks like a key', 'tem algo que parece uma chave'),
      size: say('too large', 'grande demais'),
      count: say('over the limit of the page', 'passou do limite da página'),
      unreadable: say('could not be read', 'não deu para ler'),
    },
    controls: say('Read aloud', 'Leitura em voz alta'),
    previous: say('Previous sentence', 'Frase anterior'),
    repeat: say('Repeat sentence', 'Repetir a frase'),
    next: say('Next sentence', 'Próxima frase'),
    speed: say('Speed', 'Velocidade'),
    mode: say('Mode', 'Modo'),
    modes: {
      listen: say('Listen', 'Ouvir'),
      echo: say('Listen, then repeat', 'Ouvir e depois repetir'),
      along: say('Speak along, 3 times', 'Falar junto, 3 vezes'),
    },
    settings: say('Voice and code', 'Voz e código'),
    voices: { en: say('Voice for English', 'Voz para inglês'), 'pt-BR': say('Voice for Portuguese', 'Voz para português') },
    code: say('Code', 'Código'),
    codes: {
      announce: say('Say what it is', 'Dizer o que é'),
      lines: say('Read line by line, where possible', 'Ler linha por linha, quando der'),
      skip: say('Skip', 'Pular'),
    },
    textLang: say('Language of this document', 'Língua deste documento'),
    langs: { en: say('English', 'Inglês'), 'pt-BR': say('Portuguese', 'Português') },
    onlineNotice: say(
      'This voice is online: your browser may send the text you hear to the maker of the voice.',
      'Esta voz é on-line: o navegador pode mandar o texto que você ouve para quem fez a voz.',
    ),
    onlineYes: say('Use it', 'Usar'),
    onlineNo: say('Keep the other', 'Ficar com a outra'),
    keys: say(
      'Click a sentence to start there. With a button of the player in focus, the left and right arrows change the sentence and R repeats it.',
      'Clique numa frase para começar dali. Com um botão do leitor em foco, as setas para a esquerda e a direita mudam a frase e R repete.',
    ),
    player: {
      play: say('Listen', 'Ouvir'),
      pause: say('Pause', 'Pausar'),
      reading: say('Reading', 'Lendo'),
      yourTurn: say('Your turn: repeat the sentence', 'Sua vez: repita a frase'),
      along: say('Speak along: {n} of 3', 'Fale junto: {n} de 3'),
      paused: say('Paused. It goes on from the start of the sentence.', 'Em pausa. Continua do começo da frase.'),
      end: say('End of the document.', 'Fim do documento.'),
      online: say('online', 'on-line'),
      noVoice: say(
        'This browser has no voice, so the page is only to read. Try another browser, or the same page on a phone.',
        'Este navegador não tem voz, então a página serve só para ler. Tente outro navegador, ou a mesma página no celular.',
      ),
      onlyOnline: say(
        'Every voice here for this language is online. Pick one under "Voice and code" to listen.',
        'Todas as vozes daqui para esta língua são on-line. Escolha uma em "Voz e código" para ouvir.',
      ),
      pickVoice: say('none picked', 'nenhuma escolhida'),
      failed: say(
        'The voice stopped with an error. Try again, or pick another voice.',
        'A voz parou com um erro. Tente de novo ou escolha outra voz.',
      ),
    },
  };
}
