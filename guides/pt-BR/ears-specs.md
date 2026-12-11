# Escrevendo specs em EARS

O pm lê este guia quando o usuário pede specs. Ele traz os padrões de requisito, a estrutura de pastas e os modelos; o método está no modo spec da persona pm.

## Padrões EARS

Escreva cada requisito como uma frase com "deve", usando um padrão. As cláusulas vêm sempre nesta ordem: Enquanto, Quando, o sistema deve. Cada requisito tem zero ou mais precondições, no máximo um gatilho, um nome de sistema e uma ou mais respostas.

| Padrão (EARS) | Modelo |
| --- | --- |
| Ubíquo (Ubiquitous) | O `<sistema>` deve `<resposta>`. |
| Por estado (While) | Enquanto `<precondição>`, o `<sistema>` deve `<resposta>`. |
| Por evento (When) | Quando `<gatilho>`, o `<sistema>` deve `<resposta>`. |
| Opcional (Where) | Onde `<funcionalidade estiver incluída>`, o `<sistema>` deve `<resposta>`. |
| Indesejado (If/Then) | Se `<condição indesejada>`, então o `<sistema>` deve `<resposta>`. |
| Complexo | Enquanto `<precondição>`, quando `<gatilho>`, o `<sistema>` deve `<resposta>`. |

Em specs em inglês, use While, When, Where, If/then e shall.

Regras para requisitos sem ambiguidade:
- Chame o sistema sempre pelo mesmo nome e defina cada termo do domínio uma vez no glossário.
- Use valores mensuráveis com unidade ("em até 2 segundos", "no máximo 50 caracteres"). Evite palavras que não dá para testar: rápido, fácil, amigável, adequado, etc., e/ou, conforme necessário.
- Cite entre aspas o texto exato que o usuário vê.
- Escreva um comportamento por requisito, e cubra os caminhos indesejados (entrada inválida, falta de permissão, dados vazios, tempo esgotado) com requisitos Se/então.
- Dê um ID a cada requisito, para que testes e tarefas possam se ligar a ele.

## Onde ficam as specs

Siga a convenção do projeto, se houver. Num time, a spec completa usa o mesmo layout, dentro da pasta `specs/` da execução, ao lado das curtas; dê a cada item do board uma entrada na coluna Spec. Senão:

```text
specs/<NNN>-<intencao>/
  README.md               intenção de negócio, índice das specs, mapa de dependências, links do board
  backend/<NN>-<slug>.md  uma spec de backend cada
  frontend/<NN>-<slug>.md uma spec de frontend cada
```

Cada spec de backend tem estas seções:

```markdown
# BE-<NN> <Capacidade>
Intenção: <link para o README> · Depende de: <IDs> · Board: <item>
## Responsabilidade  <uma frase, sem "e">
## Escopo            <dentro> / <fora>
## Glossário         <termo: definição>
## Informações       <cada item que o sistema recebe ou devolve: nome, significado, obrigatório, formato, limites>
## Regras            <regras de negócio, cada uma com ID>
## Requisitos        BE-<NN>-R01 <frase EARS> ... (incluindo Se/então para toda falha)
## Qualidade         <requisitos EARS com valores mensuráveis: desempenho, segurança, auditoria>
## Perguntas em aberto
```

Cada spec de frontend tem estas seções:

```markdown
# FE-<NN> <Tela ou fluxo>
Intenção: <link> · Depende de: <IDs de BE> · Board: <item>
## Responsabilidade      <uma frase>
## Usuários e pontos de entrada
## Telas                 por tela: propósito, elementos na ordem de leitura (tipo, rótulo, texto exato,
                         formato, obrigatório), ações disponíveis, navegação de entrada e saída
## Estados               carregando, vazio, parcial, erro, sucesso, sem permissão: o que o usuário vê em cada um
## Requisitos            FE-<NN>-R01 <frase EARS> ... (interações, validação com mensagens exatas, navegação)
## Acessibilidade        caminhos por teclado, ordem de foco, rótulos, anúncios (WCAG 2.2 AA)
## Responsivo            o que muda em telas pequenas, em termos observáveis
## Perguntas em aberto
```

## Conferindo uma spec

- Todo requisito segue as regras EARS acima e não cita tecnologia, tabela, endpoint nem componente.
- Cada spec tem uma responsabilidade, e backend e frontend estão separados.
- Toda tela do frontend tem elementos, textos exatos, todos os estados e o acesso por teclado descritos.
- O conjunto cobre a intenção, sem sobreposições. Dependências e itens de board estão mapeados.
- Perguntas em aberto estão listadas, em vez de adivinhadas.
