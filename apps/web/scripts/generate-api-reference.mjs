import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const docs = new URL('../src/app/docs/', import.meta.url);
const output = new URL('api-signatures.json', docs);
const content = JSON.parse(readFileSync(new URL('api-content.json', docs), 'utf8'));

const files = Object.keys(content).map((specifier) => [
  specifier, fileURLToPath(import.meta.resolve(specifier)).replace(/\.js$/, '.d.ts'),
]);
const program = ts.createProgram(files.map(([, path]) => path), {
  module: ts.ModuleKind.NodeNext,
  skipLibCheck: true,
});
const checker = program.getTypeChecker();

function declarationText(node) {
  if (ts.isVariableDeclaration(node)) return `declare const ${node.getText()};`;
  if (!ts.isClassDeclaration(node)) return node.getText();

  const source = node.getSourceFile();
  const opening = source.text.slice(node.getStart(), node.members.pos).trimEnd();
  const members = node.members
    .filter((member) => !member.modifiers?.some((modifier) =>
      modifier.kind === ts.SyntaxKind.PrivateKeyword || modifier.kind === ts.SyntaxKind.ProtectedKeyword,
    ) && !ts.isPrivateIdentifier(member.name ?? node.name))
    .map((member) => source.text.slice(member.getFullStart(), member.end));
  return `${opening}${members.join('')}\n}`;
}

function supportingTypes(node, exportedNames) {
  const source = node.getSourceFile();
  const types = new Map();
  function visit(child) {
    if (ts.isTypeReferenceNode(child) && ts.isIdentifier(child.typeName)) {
      const name = child.typeName.text;
      if (!exportedNames.has(name) && !types.has(name)) {
        const declaration = checker.getSymbolAtLocation(child.typeName)?.declarations?.[0];
        if (declaration?.getSourceFile() === source &&
            (ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration))) {
          types.set(name, declaration.getText());
          ts.forEachChild(declaration, visit);
        }
      }
    }
    ts.forEachChild(child, visit);
  }
  visit(node);
  return [...types.values()];
}

const signatures = Object.fromEntries(files.map(([specifier, path]) => {
  const source = program.getSourceFile(path);
  const module = source && checker.getSymbolAtLocation(source);
  assert(module, `Build the packages before generating the reference: ${path}`);
  const exports = new Map(checker.getExportsOfModule(module).map((symbol) => [
    symbol.getName(), symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol,
  ]));
  assert.deepEqual(Object.keys(content[specifier]).sort(), [...exports.keys()].sort(),
    `Update the API descriptions and examples for ${specifier}`);

  const entries = Object.fromEntries(Object.entries(content[specifier]).map(([name, [description, example]]) => {
    const declarations = exports.get(name).declarations;
    assert(declarations?.length, `Missing declaration for ${specifier} ${name}`);
    const typeOnly = declarations.every((node) => ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node));
    assert(description && (typeOnly || example), `Missing reference content for ${specifier} ${name}`);

    const signature = declarations.map(declarationText).join('\n');
    const exportedNames = new Set(exports.keys());
    const related = new Set(declarations.flatMap((node) => supportingTypes(node, exportedNames)));
    return [name, { signature: [signature, ...related].join('\n\n'), typeOnly }];
  }));
  return [specifier, entries];
}));

const generated = `${JSON.stringify(signatures, null, 2)}\n`;
if (process.argv.includes('--check')) {
  assert(readFileSync(output, 'utf8').replace(/\r\n/g, '\n') === generated,
    'API signatures changed. Run node apps/web/scripts/generate-api-reference.mjs after building packages.');
} else {
  writeFileSync(output, generated);
}
