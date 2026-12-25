import { readFileSync, globSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

// Parse TypeScript so multiline assertions and comments are handled identically.
export function checkAssertions(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const errors = []
  function report(node, reason) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart())
    errors.push(`${file}:${line + 1} ${reason}`)
  }
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'expect') {
      for (let p = node.parent; p && !ts.isFunctionLike(p); p = p.parent) {
        if (
          (ts.isIfStatement(p) && !p.elseStatement) ||
          ts.isConditionalExpression(p) ||
          (ts.isBinaryExpression(p) &&
            [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind))
        ) {
          report(node, 'An assertion can be silently skipped')
          break
        }
      }
      const value = node.arguments[0]
      const matcher = node.parent
      if (value && ts.isPropertyAccessExpression(matcher) && ts.isCallExpression(matcher.parent)) {
        const rhs = matcher.parent.arguments[0]
        if (
          ts.isLiteralExpression(value) ||
          [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(value.kind) ||
          (rhs &&
            ['toBe', 'toEqual', 'toStrictEqual'].includes(matcher.name.text) &&
            rhs.getText() === value.getText())
        ) {
          report(node, 'Assert a computed result against an independent expectation')
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return errors
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = globSync(['tests/**/*.spec.ts', 'tests/**/*.test.ts', 'tests/**/*.e2e.ts'])
  if (!files.length) throw Error('No tests found')
  const errors = files.flatMap((file) => checkAssertions(file, readFileSync(file, 'utf8')))
  console.log('Checked', files.length, 'files for conditional and tautological assertions')
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  }
}
