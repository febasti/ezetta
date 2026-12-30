import js from '@eslint/js'
import globals from 'globals'
import prettier from 'eslint-config-prettier'
import svelte from 'eslint-plugin-svelte'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'node_modules',
      'out',
      'out-gallery',
      'out-haiku',
      'dist',
      '_build',
      'coverage',
      'test-results',
      'tests/fixtures',
      '.*/', // local tool folders
      'tools/ulysses2typst',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...svelte.configs['flat/recommended'],
  prettier,
  ...svelte.configs['flat/prettier'],
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  {
    // A promise that nobody waits for and nobody handles loses its error without a word, and here
    // an error may be a sheet that was not written. These rules read the types, so they know what
    // is a promise; the code says `void` where it lets one go on purpose.
    files: ['src/**/*.ts', 'src/**/*.svelte', 'tests/e2e/**/*.ts', 'tests/perf/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: [
          './tsconfig.core.json',
          './tsconfig.node.json',
          './tsconfig.web.json',
          './tsconfig.e2e.json',
        ],
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.svelte'],
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      // A `switch` over the kinds of something names every kind, or says what the rest gets.
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
    },
  },
  {
    // The design foundation (docs/DESIGN.md, "Foundation"): screens are made of the kit's blocks, so
    // a feature does not draw its own button, field or menu. A control of a kind the kit has no block
    // for (a colour swatch, a grid of symbols, the picture of a template) says why in a disable
    // comment; plain DOM shared with the editor uses the kit's DOM classes (ui/kit/dom.css).
    files: ['src/renderer/features/**/*.svelte'],
    rules: {
      'svelte/no-restricted-html-elements': [
        'error',
        {
          elements: ['button', 'input', 'select', 'textarea'],
          message:
            'Use a block from ui/kit (docs/DESIGN.md, "Foundation"). A control the kit has no block for needs a disable comment that says why.',
        },
      ],
    },
  },
  {
    // `core` stays free of Electron, Node and the other layers. A backstop for the import-boundary
    // check (.dependency-cruiser.cjs), which is the real enforcement.
    files: ['src/core/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            'electron',
            'node:*',
            '@main/*',
            '@shared/*',
            '**/main/**',
            '**/preload/**',
            '**/renderer/**',
            '**/shared/**',
          ],
        },
      ],
    },
  },
)
