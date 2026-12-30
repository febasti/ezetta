/**
 * What the model on the writer's computer is told, and the form its answers have. Tried on sixty
 * questions to a real library: a change here has to be tried on them again.
 */

export interface Prompt {
  system: string
  user: string
  /** The JSON schema the answer keeps to. */
  schema: object
  maxTokens: number
}

/** A stretch of a work of the writer's library, as the search found it. */
export interface Passage {
  title: string
  names: readonly string[]
  year: string | null
  text: string
}

const WORDINGS = `Ein Forscher sucht in deutschen und englischen Fachbüchern nach der Antwort auf eine Frage. Schreib die Frage für die Suche auf.
- "deutsch": die Frage auf Deutsch, in richtiger Schreibung, vor allem der Namen, sonst unverändert. Fachwörter und Namen in anderer Sprache bleiben, wie sie sind.
- "englisch": dieselbe Frage auf Englisch, mit den Wörtern, die englische Fachbücher dafür haben.
Beantworte die Frage nicht.`

const FIND = `Du suchst in Textstellen aus der Bibliothek eines Forschers die Antwort auf eine Frage. Die Frage kann Tippfehler haben, auch in Namen.
Regeln:
- Eine Stelle zählt nur, wenn in ihr ein Satz steht, der genau diese Frage beantwortet: dieselbe Sache, dasselbe Ereignis, dieselbe Größe. Ein ähnliches Thema genügt nicht, eine Zahl zu etwas anderem auch nicht.
- Fragt sie, was etwas ist oder bedeutet, zählt ein Satz, der es bestimmt. Fragt sie, wo jemand über etwas schreibt, zählt ein Satz dieser Person (die Verfasser stehen vor dem Titel), der davon handelt.
- Schreib den Satz (oder den Teil, der die Antwort enthält) Zeichen für Zeichen aus der Stelle ab, in ihrer Sprache.
- Nutze kein eigenes Wissen. Die meisten Stellen beantworten die Frage nicht. Beantwortet keine sie, gib eine leere Liste zurück; das ist oft richtig.
- Nennen Stellen verschiedene Antworten, gib jede an.
- "antwort" ist kurz: das Datum, der Name, die Zahl, bei einer Aufzählung ihre Teile, bei einer Erklärung ein knapper Halbsatz.`

const text = (maxLength: number): object => ({ type: 'string', maxLength })
const object = (properties: Record<string, object>): object => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
})

/** The question for the search. Answered with `{ deutsch, englisch }`. */
export function wordingsPrompt(question: string): Prompt {
  return {
    system: WORDINGS,
    user: question,
    schema: object({ deutsch: text(200), englisch: text(200) }),
    maxTokens: 160,
  }
}

const oneSpace = (words: string): string => words.replace(/\s+/g, ' ')

/** Who wrote it, and what it is called. */
const nameOf = ({ names, title }: Passage): string =>
  `${names.slice(0, 3).join(', ') || 'o. A.'}: ${title}`

/** The first look, at some passages at once. Answered with `{ funde: [{ stelle, satz, antwort }] }`. */
export function findPrompt(question: string, passages: readonly Passage[]): Prompt {
  const listed = passages.map(
    (passage, i) =>
      `[${i + 1}] (${nameOf({ ...passage, title: passage.title.slice(0, 70) })}, ${passage.year ?? 'o. J.'})\n${oneSpace(passage.text)}`,
  )
  return {
    system: FIND,
    user: `Textstellen:\n\n${listed.join('\n\n')}\n\nFrage: ${question}`,
    schema: object({
      funde: {
        type: 'array',
        maxItems: 4,
        items: object({ stelle: { type: 'integer' }, satz: text(500), antwort: text(160) }),
      },
    }),
    maxTokens: 1000,
  }
}

const JUDGE = `Ein Forscher stellt eine Frage. Du bekommst einen Satz aus einem Buch mit einer Angabe und urteilst, ob die Angabe die Frage beantwortet.
"gefragt": Was will die Frage wissen? In wenigen Worten. Bei einer Zeit: die Zeit wovon genau.
"thema": Worauf bezieht sich die Angabe in diesem Satz? In wenigen Worten, mit Namen. Bei einer Zeit: die Zeit wovon genau. Der Textausschnitt hilft, "es", "er" oder "der Park" aufzulösen.
"urteil":
- "ja": Beides ist dasselbe, und die Angabe beantwortet die Frage, ganz oder zu einem Teil. Auch wenn der Satz es anders ausdrückt, Nebensachen erwähnt, oder andere Quellen etwas anderes sagen.
- "andere_sache": Die Angabe gehört zu etwas anderem als dem Gefragten: zu einem anderen Ort, einer anderen Person, einem anderen Ereignis, einem viel größeren oder kleineren Zeitraum, oder zu einer anderen Größe.
- "nicht_belegt": Der Satz spricht zwar von der Sache, sagt aber die Antwort nicht.`

/** The second look: one find by itself. Answered with `{ gefragt, thema, urteil }`. */
export function judgePrompt(
  question: string,
  find: { answer: string; sentence: string },
  passage: Passage,
): Prompt {
  const whole = oneSpace(passage.text)
  const at = whole.indexOf(find.sentence.slice(0, 40))
  const around =
    at < 0
      ? whole.slice(0, 1400)
      : whole.slice(Math.max(0, at - 500), at + find.sentence.length + 300)
  return {
    system: JUDGE,
    user: `Buch: ${nameOf(passage)}\nTextausschnitt: ${around}\n\nSatz: ${find.sentence}\nAngabe: ${find.answer}\n\nFrage: ${question}`,
    schema: object({
      gefragt: text(120),
      thema: text(120),
      urteil: { enum: ['ja', 'andere_sache', 'nicht_belegt'] },
    }),
    maxTokens: 200,
  }
}

const SAY = `Du bekommst einen Ausschnitt aus einem Buch. Ein Satz steht zwischen ⟦ und ⟧, und aus ihm wurde eine Angabe genommen. Schreib einen vollständigen deutschen Satz darüber, was laut Text mit dieser Angabe gemeint ist, so dass man ihn ohne den Text versteht.
Beispiel: Angabe "1889" → "1889 wurde der Eiffelturm in Paris zur Weltausstellung eröffnet." Nicht: "1889".
- Nenne wer, was genau geschah und wo, mit vollen Namen; löse "er", "she", "it", "the site" mit dem Text davor auf.
- Ist etwas das erste seiner Art, sag das erste wovon ("die erste Reise nach Ägypten", nicht "die erste Reise").
- Nimm nichts hinzu, was der Text nicht sagt.`

const bookOf = (passage: Passage): string =>
  `Buch: ${nameOf(passage)}${passage.year ? ` (${passage.year})` : ''}`

/** So much of the text before and behind a sentence says who and what it is about. */
const BEFORE = 700
const BEHIND = 300

/**
 * What the source says of a find, as a sentence of its own. The model is not told the question, so
 * that it does not bend the source towards it. Answered with `{ satz }`.
 */
export function sayPrompt(
  find: { answer: string; sentence: string },
  passage: Passage & { before: string; after: string },
): Prompt {
  const before = oneSpace(passage.before)
  const text = oneSpace(`${before} ${passage.text} ${passage.after}`)
  const sentence = oneSpace(find.sentence)
  const at = Math.max(text.indexOf(sentence.slice(0, 40), before.length), before.length)
  const to = at + sentence.length
  const around = `${text.slice(Math.max(0, at - BEFORE), at)}⟦${text.slice(at, to)}⟧${text.slice(to, to + BEHIND)}`
  return {
    system: SAY,
    user: `${bookOf(passage)}\nText: ${around}\n\nAngabe: ${find.answer}`,
    // Without a least length it says the answer alone.
    schema: object({ satz: { type: 'string', minLength: 45, maxLength: 320 } }),
    maxTokens: 150,
  }
}

const MATCH = `Ein Forscher stellt eine Frage. Du bekommst eine Aussage aus einem Buch und eine Angabe daraus. Beantwortet die Aussage mit dieser Angabe genau diese Frage?
"gefragt": Was will die Frage wissen? In wenigen Worten, mit Namen.
"gesagt": Wozu gehört die Angabe in der Aussage? In wenigen Worten, mit Namen.
"urteil":
- "ja": Dieselbe Sache, dieselbe Person, derselbe Ort, dasselbe Ereignis, und die Angabe ist die gesuchte Antwort oder ein Teil davon. Andere Wörter für dasselbe, ein genaueres oder ungenaueres Datum und Nebensachen schaden nicht.
- "teils": Sehr nah, aber etwas Wichtiges bleibt offen.
- "nein": Die Angabe gehört zu etwas anderem: einem anderen Ereignis, einer anderen Person, einer anderen Ausgabe oder Reise, einem anderen Schritt (eröffnet ist nicht gegründet, dargestellt ist nicht eröffnet), oder sie ist keine Antwort auf diese Art von Frage.`

/** The question and what the source says, without the source. Answered with `{ urteil }` and more. */
export function matchPrompt(
  question: string,
  { answer, said }: { answer: string; said: string },
  passage: Passage,
): Prompt {
  return {
    system: MATCH,
    user: `Frage: ${question}\n\n${bookOf(passage)}\nAussage: ${said}\nAngabe: ${answer}`,
    schema: object({
      gefragt: text(120),
      gesagt: text(140),
      urteil: { enum: ['ja', 'teils', 'nein'] },
    }),
    maxTokens: 160,
  }
}

const COMPARE = `Ein Forscher stellt eine Frage. Du bekommst nummerierte Aussagen aus Büchern, jede mit einer Angabe daraus. Vergleiche sie und entscheide für jede, ob ihre Angabe die Antwort auf genau diese Frage ist.
"gefragt": Was will die Frage wissen? In wenigen Worten, mit Namen.
"urteile": für jede Aussage der Reihe nach:
- "ja": Die Angabe ist die gesuchte Antwort oder ein Teil davon: dieselbe Sache, dieselbe Person, dasselbe Ereignis, auch in anderen Worten oder ungenauer. Zwei Bücher können Verschiedenes über dieselbe Sache sagen; dann ist beides "ja".
- "nein": Die Angabe gehört zu etwas anderem (einem anderen Ereignis, einer anderen Person, einer späteren Reise oder Ausstellung), oder sie ist keine Antwort auf diese Art von Frage.
Es kann sein, dass keine Aussage die Frage beantwortet.`

/** All of them side by side. Answered with `{ gefragt, urteile: [{ nr, urteil }] }`, one for each. */
export function comparePrompt(
  question: string,
  all: readonly { answer: string; said: string }[],
): Prompt {
  const listed = all.map(({ answer, said }, i) => `${i + 1}. ${said} [Angabe: ${answer}]`)
  return {
    system: COMPARE,
    user: `Frage: ${question}\n\n${listed.join('\n')}`,
    schema: object({
      gefragt: text(140),
      urteile: {
        type: 'array',
        minItems: all.length,
        maxItems: all.length,
        items: object({ nr: { type: 'integer' }, urteil: { enum: ['ja', 'nein'] } }),
      },
    }),
    maxTokens: 100 + 22 * all.length,
  }
}

const NAMES =
  'Welche Eigennamen in der Frage sagen, um welche Person, welchen Ort oder welches Werk es geht? Gib jeden Namen als Liste von Schreibweisen, wie er in deutschen und in englischen Büchern steht, ohne Gattungswörter wie Museum, Park, Grabung, Koloss. Hat die Frage keinen Eigennamen, gib eine leere Liste.'

/** The names in a question. Answered with `{ namen: [] }`. */
export function namesPrompt(question: string): Prompt {
  return {
    system: NAMES,
    user: question,
    schema: object({ namen: { type: 'array', maxItems: 8, items: text(50) } }),
    maxTokens: 150,
  }
}
