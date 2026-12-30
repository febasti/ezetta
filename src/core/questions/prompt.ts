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
