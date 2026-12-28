import { checkerLanguage, ignoreKey, isCheckedLanguage, languageChoices } from '@core/proof/issues'
import type { ProofCategory, ProofIssue } from '@core/proof/issues'
import type { ProofState } from '@shared/proof'
import { call } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { persist, stored } from '../../lib/settings'
import { proofActive } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'

/** Of how many switched-off rules the description is kept. */
const RULE_NAMES_KEPT = 100

/** The descriptions kept from earlier runs, as far as they are what was written. */
function keptRuleNames(): Record<string, string> {
  const kept = stored('proofRuleNames')
  if (typeof kept !== 'object' || kept === null || Array.isArray(kept)) return {}
  return Object.fromEntries(
    Object.entries(kept).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  )
}

export const CATEGORIES: readonly ProofCategory[] = ['spelling', 'grammar', 'style', 'typography']

/**
 * Spelling and grammar as the renderer sees it: how the checker is, the dictionaries, and
 * the settings of the project. The checking itself is the editor's (`proofing.ts`).
 */
class ProofStore {
  state = $state<ProofState>('off')
  /** Words of the personal and the project dictionary. */
  words = $state.raw<ReadonlySet<string>>(new Set())
  /** Counts up when what the editor draws could change without a new check (a word, an ignore). */
  version = $state(0)

  /** Occurrences ignored in this session. */
  private ignored = new Set<string>()
  private started = false

  /** The settings of the project, with the checker's language worked out. */
  settings = $derived.by(() => {
    const snapshot = project.snapshot
    const proofing = snapshot?.proofing
    return {
      language: checkerLanguage(snapshot?.language ?? 'de', proofing?.language || undefined),
      level: proofing?.level ?? 'default',
      disabledRules: proofing?.disabledRules ?? [],
      disabledCategories: (proofing?.disabledCategories ?? []) as ProofCategory[],
    }
  })

  /** The languages the text can be checked in ("de-DE", "en-GB", …), the project's own first. */
  languages = $derived(languageChoices(project.snapshot?.language ?? 'de'))

  /** Whether the text's language is one of them. In any other nothing is checked, and that is said. */
  knowsLanguage = $derived(isCheckedLanguage(this.settings.language))

  /** The name of a language in the interface's own ("Englisch (Kanada)"). */
  languageName(code: string): string {
    try {
      return (
        new Intl.DisplayNames([i18n.locale], { type: 'language', languageDisplay: 'standard' }).of(
          code,
        ) ?? code
      )
    } catch {
      return code // the project file may name anything
    }
  }

  /** How the checker is, in words. */
  stateText = $derived(
    this.knowsLanguage
      ? i18n.t(`proof.state.${this.state}`)
      : i18n.t('proof.noLanguage', { language: this.languageName(this.settings.language) }),
  )

  async setLanguage(language: string): Promise<void> {
    await project.setProofing({ language })
  }

  init(): void {
    window.api.on.proof.statusChanged(({ state }) => (this.state = state))
  }

  /** Starts the checker and reads the dictionaries. */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    void this.loadWords()
    const result = await window.api.proof.start({})
    if (result.ok) this.state = result.value.state
  }

  /** A project was opened or closed: its dictionary is another one. */
  projectChanged(): void {
    if (this.started) void this.loadWords()
  }

  ignoredSet = (): ReadonlySet<string> => this.ignored

  async loadWords(): Promise<void> {
    const result = await window.api.proof.words({})
    if (!result.ok) return
    this.words = new Set([...result.value.personal, ...result.value.project])
    this.version += 1
  }

  async addWord(scope: 'personal' | 'project', word: string): Promise<void> {
    const result = await call(window.api.proof.addWord({ scope, word }))
    if (!result) return
    this.words = new Set([...result.personal, ...result.project])
    this.version += 1
  }

  ignore(issue: ProofIssue): void {
    this.ignored.add(ignoreKey(issue))
    this.version += 1
  }

  async disableRule(ruleId: string): Promise<void> {
    // What the rule is about, in the checker's words, for the list of what is switched off: the
    // project keeps the rule's id, which says nothing to a writer.
    const about = editor.issues.find((issue) => issue.ruleId === ruleId)?.ruleDescription.trim()
    if (about) {
      const names = Object.entries({ ...this.ruleNames, [ruleId]: about.slice(0, 200) })
      this.ruleNames = Object.fromEntries(names.slice(-RULE_NAMES_KEPT))
      persist('proofRuleNames', this.ruleNames)
    }
    const current = project.snapshot?.proofing.disabledRules ?? []
    if (!current.includes(ruleId))
      await project.setProofing({ disabledRules: [...current, ruleId] })
  }

  /** What the rules that were switched off on this computer are about, by id. */
  ruleNames = $state<Record<string, string>>(keptRuleNames())

  /**
   * How a switched-off rule is named in the list: by what it is about where that is known, a rule
   * of the spelling check (which an earlier version let be switched off whole) as what it is, and
   * else by its id.
   */
  ruleName(ruleId: string): string {
    if (/SPELLER_RULE|MORFOLOGIK_RULE|HUNSPELL/.test(ruleId)) return i18n.t('proof.rule.spelling')
    return this.ruleNames[ruleId] ?? ruleId
  }

  async enableRule(ruleId: string): Promise<void> {
    const current = project.snapshot?.proofing.disabledRules ?? []
    await project.setProofing({ disabledRules: current.filter((id) => id !== ruleId) })
  }

  /** The strict level (LanguageTool's "picky"): more hints on style, wording and punctuation. */
  async setPicky(on: boolean): Promise<void> {
    await project.setProofing({ level: on ? 'picky' : 'default' })
  }

  async toggleCategory(category: ProofCategory): Promise<void> {
    const current = project.snapshot?.proofing.disabledCategories ?? []
    await project.setProofing({
      disabledCategories: current.includes(category)
        ? current.filter((c) => c !== category)
        : [...current, category],
    })
  }
}

export const proof = new ProofStore()

/**
 * The open sheet is being checked and nothing is marked in it yet: the first answer is still coming
 * (a long sheet, a slow computer). The text says so, so that no underline is not read as no
 * mistake. A check after typing, with the marks there, shows nothing.
 */
export function proofWaiting(): boolean {
  return (
    proofActive() &&
    editor.path !== null &&
    editor.proofChecking &&
    editor.issues.length === 0 &&
    proof.knowsLanguage &&
    (proof.state === 'off' || proof.state === 'starting' || proof.state === 'ready')
  )
}
