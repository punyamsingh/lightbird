// Writes dist/custom-elements.json, which tells editors and documentation tools what the element has:
// https://github.com/webcomponents/custom-elements-manifest. Run after tsup. Properties, methods and
// types come from the class. Attributes, events and CSS names come from its doc comment, and have to
// match what the code uses.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ELEMENT = 'LightBirdPlayerElement';
const root = fileURLToPath(new URL('.', import.meta.url));
const text = (parts) => ts.displayPartsToString(parts).replace(/\s*\n\s*/g, ' ').trim();

/** `{type} name - description`, or without the type. */
function parseTag(tag, comment) {
  const [, type, name, description] = /^(?:\{([^}]+)\}\s*)?([\w-]+)\s+-\s+(.+)$/s.exec(comment) ?? [];
  if (!name) throw new Error(`@${tag} ${comment}: expected "{type} name - description".`);
  return { name, ...(type && { type: { text: type } }), description };
}

function sameNames(what, documented, used) {
  const names = new Set(documented.map(({ name }) => name));
  const wrong = [...used.filter((name) => !names.has(name)), ...[...names].filter((name) => !used.includes(name))];
  if (wrong.length) throw new Error(`The doc comment of ${ELEMENT} and its code differ in these ${what}: ${wrong.join(', ')}`);
}

/** @param {string} directory Folder of the package, with its source in src/. */
export function describeElement(directory = root) {
  const { config } = ts.readConfigFile(join(directory, 'tsconfig.json'), ts.sys.readFile);
  const { options, fileNames } = ts.parseJsonConfigFileContent(config, ts.sys, directory);
  const program = ts.createProgram(fileNames, options);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(join(directory, 'src/lightbird-player.ts').replaceAll('\\', '/'));
  const element = source.statements.find((node) => ts.isClassDeclaration(node) && node.name?.text === ELEMENT);
  const symbol = checker.getSymbolAtLocation(element.name);

  const tags = (name) => symbol.getJsDocTags(checker).filter((tag) => tag.name === name).map((tag) => parseTag(name, text(tag.text)));
  const attributes = tags('attr');
  const events = tags('fires').map((event) => ({ ...event, type: { text: 'CustomEvent<LightBirdEventDetail>' } }));
  const cssParts = tags('csspart');
  const cssProperties = tags('cssprop');
  const slots = tags('slot');

  const code = readdirSync(join(directory, 'src')).map((file) => readFileSync(join(directory, 'src', file), 'utf8')).join('\n');
  const all = (pattern) => [...new Set([...code.matchAll(pattern)].map(([, name]) => name))];
  const list = (pattern) => [...pattern.exec(code)[1].matchAll(/'([\w-]+)'/g)].map(([, name]) => name);
  const observed = list(/get observedAttributes\(\)[^{]*\{\s*return \[([^\]]*)\]/);
  sameNames('attributes', attributes, [...new Set([...observed, ...all(/this\.(?:get|has)Attribute\('([\w-]+)'\)/g)])]);
  sameNames('events', events, [...new Set([...list(/const FORWARDED_EVENTS = \[([^\]]*)\]/), ...all(/this\.emit\('([\w-]+)'/g)])]);
  // Every button of the control bar has a part and a slot that are named after its icon.
  const buttons = all(/makeButton\('([\w-]+)'/g).map((name) => `${name}-button`);
  sameNames('CSS parts', cssParts, ['button', ...buttons, ...all(/setAttribute\('part', '([\w-]+)'\)/g)]);
  sameNames('CSS properties', cssProperties, all(/(--lb-[\w-]+)(?=[:,)])/g));
  const icons = [.../const ICONS = \{([\s\S]*?)\n\};/.exec(code)[1].matchAll(/^ {2}'?([\w-]+)'?:/gm)].map(([, name]) => `icon-${name}`);
  sameNames('slots', slots, [...all(/makeSlot\('([\w-]+)'\)/g), ...icons]);

  const print = (type) => checker.typeToString(type, element, ts.TypeFormatFlags.NoTruncation);
  const members = element.members
    .filter(({ name, modifiers }) => name && !modifiers?.some(({ kind }) => kind === ts.SyntaxKind.PrivateKeyword || kind === ts.SyntaxKind.StaticKeyword))
    .filter(({ name }) => !/Callback$/.test(name.text))
    // A getter and its setter are one property.
    .filter((member) => !ts.isSetAccessor(member))
    .map((member) => {
      const own = checker.getSymbolAtLocation(member.name);
      const type = checker.getTypeOfSymbolAtLocation(own, member);
      const description = text(own.getDocumentationComment(checker));
      const shared = { name: member.name.text, ...(description && { description }) };
      if (ts.isMethodDeclaration(member)) {
        return { kind: 'method', ...shared, return: { type: { text: print(type.getCallSignatures()[0].getReturnType()) } } };
      }
      const attribute = attributes.find(({ name }) => name.replaceAll('-', '') === member.name.text.toLowerCase());
      if (attribute) attribute.fieldName = member.name.text;
      const readonly = !element.members.some((other) => ts.isSetAccessor(other) && other.name.text === member.name.text);
      return { kind: 'field', ...shared, type: { text: print(type) }, ...(readonly && { readonly }), ...(attribute && { attribute: attribute.name }) };
    });

  const declaration = { name: ELEMENT, module: 'dist/index.js' };
  return {
    schemaVersion: '1.0.0',
    readme: 'README.md',
    modules: [{
      kind: 'javascript-module',
      path: 'dist/index.js',
      declarations: [{
        kind: 'class', name: ELEMENT, customElement: true, tagName: 'lightbird-player',
        description: text(symbol.getDocumentationComment(checker)),
        superclass: { name: 'HTMLElement' },
        attributes, members, events, slots, cssParts, cssProperties,
      }],
      exports: [
        { kind: 'js', name: ELEMENT, declaration },
        { kind: 'custom-element-definition', name: 'lightbird-player', declaration },
      ],
    }],
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(root, 'dist/custom-elements.json'), `${JSON.stringify(describeElement(), null, 2)}\n`);
}
