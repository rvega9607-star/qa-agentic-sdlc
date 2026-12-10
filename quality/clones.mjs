import { createHash } from 'node:crypto';
import ts from 'typescript';

export const windowSize = 100;

// Scan lexical tokens. Whitespace and comments have no effect, but identifiers
// and literal values stay significant, as they often distinguish business rules.
export function findClones(files, size = windowSize) {
  const windows = new Map();
  for (const [file, source] of files) {
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source);
    const starts = ts.computeLineStarts(source);
    const tokens = [];
    for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
      const position = scanner.getTokenPos();
      const line = ts.computeLineAndCharacterOfPosition(starts, position).line + 1;
      tokens.push({ value: scanner.getTokenText(), line });
    }
    for (let i = 0; i + size <= tokens.length; i++) {
      const content = tokens.slice(i, i + size).map((token) => token.value);
      const hash = createHash('sha256').update(JSON.stringify(content)).digest('hex');
      const matches = windows.get(hash) ?? [];
      const previous = matches.at(-1);
      if (!previous || previous.file !== file || i - previous.index >= size) {
        matches.push({ file, index: i, line: tokens[i].line });
      }
      windows.set(hash, matches);
    }
  }
  return [...windows.entries()].filter(([, matches]) => matches.length > 1);
}
