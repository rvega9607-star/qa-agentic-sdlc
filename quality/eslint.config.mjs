import parser from '@typescript-eslint/parser';

export default [
  {
    files: ['src/**/*.ts', 'checks/**/*.ts', 'quality/**/*.mjs', 'mcp/**/*.mjs'],
    languageOptions: { parser, ecmaVersion: 'latest', sourceType: 'module' },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-async-promise-executor': 'error',
      'no-debugger': 'error',
      'no-dupe-else-if': 'error',
      'no-eval': 'error',
      'no-fallthrough': 'error',
      'no-new-func': 'error',
      'no-self-assign': 'error',
      'no-throw-literal': 'error',
      'no-unsafe-finally': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
];
