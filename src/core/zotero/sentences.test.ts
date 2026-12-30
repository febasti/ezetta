import { expect, it } from 'vitest'
import { sentencesOf } from './sentences'

const split = (text: string): string[] =>
  sentencesOf(text).map(({ from, to }) => text.slice(from, to))

it('ends a sentence at a stop with a capital behind it, and what closes with it', () => {
  expect(split('Eins ist da. „Zwei auch!“ Ist drei (es ist wahr.) Vier?')).toEqual([
    'Eins ist da.',
    '„Zwei auch!“',
    'Ist drei (es ist wahr.)',
    'Vier?',
  ])
})

it('keeps the number of a note with its sentence', () => {
  expect(split('So steht es da.12 Und weiter. “Quoted.”3 Next.')).toEqual([
    'So steht es da.12',
    'Und weiter.',
    '“Quoted.”3',
    'Next.',
  ])
})

it.each([
  'Das sagt vgl. Simmel und Bd. IV auch.',
  'Am 3. Mai kam z. B. Weber.',
  'Im XIX. Jahrhundert schrieb G. Simmel das.',
  'He says, cf. Tarde and ed. Clark, no. Two.',
  'Es ist … so, sagte er! und ging.',
])('ends none within %s', (text) => {
  expect(split(text)).toEqual([text])
})

it('ends one behind a year', () => {
  expect(split('Das war 1903. Dann kam es.')).toHaveLength(2)
})
