import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { parseSync } from '@babel/core'

const root = fileURLToPath(new URL('../', import.meta.url))
function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? sourceFiles(resolve(directory, entry.name)) : /\.(js|vue)$/.test(entry.name) ? [resolve(directory, entry.name)] : [])
}
const files = sourceFiles(resolve(root, 'src'))

// Parse static imports (including side effects) and re-exports in JS and Vue,
// rather than matching comments and strings that look like imports.
function dependenciesOf(file) {
  let source = readFileSync(file, 'utf8')
  if (file.endsWith('.vue')) {
    const { descriptor } = parse(source, { filename: file })
    source = [descriptor.script?.content, descriptor.scriptSetup?.content].join('\n')
  }
  const ast = parseSync(source, { filename: file, configFile: false, babelrc: false, sourceType: 'module' })
  return ast.program.body.map(node => node.source?.value)
    .filter(path => path?.startsWith('.')).map(path => resolve(dirname(file), path))
}
const graph = new Map(files.map(file => [file, dependenciesOf(file)]))

test('every relative import resolves and source modules have no dependency cycles', () => {
  const visiting = new Set(), visited = new Set()
  function visit(file) {
    assert.ok(!visiting.has(file), `cyclic dependency at ${relative(root, file)}`)
    if (visited.has(file)) return
    visiting.add(file)
    for (const child of graph.get(file)) {
      assert.ok(existsSync(child), `${relative(root, file)} imports missing ${relative(root, child)}`)
      if (graph.has(child)) visit(child)
    }
    visiting.delete(file); visited.add(file)
  }
  for (const file of files) visit(file)
})

test('runtime layers depend on contracts and injected adapters, never on sibling runtimes', () => {
  const layer = file => relative(resolve(root, 'src'), file).split('/')[0]
  const allowed = {
    shared: [],
    'tasks.js': ['shared'],
    domain: ['shared'],
    platform: ['shared'],
    storage: ['domain', 'shared'],
    services: ['domain', 'shared'],
    worker: ['platform', 'shared', 'tasks.js'],
    background: ['platform', 'storage', 'services', 'shared', 'tasks.js'],
    content: ['domain', 'platform', 'shared', 'tasks.js'],
    popup: ['domain', 'shared', 'tasks.js']
  }
  for (const [file, dependencies] of graph) {
    const owner = layer(file)
    if (!allowed[owner]) continue
    for (const dependency of dependencies) {
      const target = layer(dependency)
      assert.ok(owner === target || allowed[owner].includes(target),
        `${relative(root, file)} must not import ${relative(root, dependency)}`)
    }
  }
})

test('domain, service, storage, and popup controllers do not access global Chrome APIs', () => {
  for (const file of files.filter(path => /\/src\/(domain|services|storage|popup)\//.test(path))) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /\bchrome\s*\./, `${relative(root, file)} bypasses the injected platform boundary`)
  }
})

test('all Vue components compile and display components do not own persistence or Chrome APIs', () => {
  for (const file of files.filter(path => path.endsWith('.vue'))) {
    const source = readFileSync(file, 'utf8')
    const { descriptor, errors } = parse(source, { filename: file })
    assert.deepEqual(errors, [])
    compileScript(descriptor, { id: file })
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: file, id: file }).errors, [])
    if (!file.endsWith('/App.vue')) assert.doesNotMatch(source, /\b(?:chrome|localStorage)\b/)
  }
})
