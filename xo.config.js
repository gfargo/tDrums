import eslintConfigXoReact from 'eslint-config-xo-react'

/**
@type {import('xo').FlatXoConfig}
*/
const xoConfig = [
  {
    ignores: ['dist', '**/*.md'],
  },
  ...eslintConfigXoReact({ space: true }),
  {
    // Prettier formats the code (see `yarn lint`), so xo only checks logic.
    prettier: 'compat',
    space: true,
    semicolon: false,
    rules: {
      'unicorn/filename-case': 'off',
      '@stylistic/no-mixed-operators': 'off',
      '@stylistic/jsx-tag-spacing': 'off',
      'unicorn/consistent-boolean-name': 'off',
      'unicorn/consistent-class-member-order': 'off',
      // Tests are written in src/test and run from dist/test.
      'ava/no-ignored-test-files': 'off',
      // Pads, steps and pattern slots are fixed grids, so an index is an identity.
      '@eslint-react/no-array-index-key': 'off',
      // Outputs expose their kind and name as plain readonly fields.
      '@typescript-eslint/class-literal-property-style': 'off',
    },
  },
  {
    // The input handler is long but flat.
    files: ['src/ui/app.tsx'],
    rules: { complexity: ['error', 40] },
  },
  {
    // Noise generators, WAV and MIDI encoding work on bits and bytes.
    files: ['src/audio/**', 'src/test/midi-reader.ts', 'src/drums/synth.ts'],
    rules: { 'no-bitwise': 'off' },
  },
  {
    // Shared fakes live next to the tests; they hold no tests of their own.
    files: ['src/test/**'],
    rules: {
      'node-test/no-import-test-files': 'off',
      // Fake child processes mirror Node's EventEmitter-based API.
      'unicorn/prefer-event-target': 'off',
    },
  },
]

export default xoConfig
