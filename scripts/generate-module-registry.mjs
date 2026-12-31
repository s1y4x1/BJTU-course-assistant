// Run node scripts/generate-module-registry.mjs [--check] after editing modules/*/module.json.
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const modulesDir = join(root, 'modules');
const registry = join(root, 'core/module-registry.js');
const start = '  // BEGIN GENERATED MODULES (scripts/generate-module-registry.mjs)';
const end = '  // END GENERATED MODULES';
const definitions = new Map();

for (const dir of readdirSync(modulesDir, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const path = join(modulesDir, dir.name, 'module.json');
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') continue;
    throw error;
  }
  const { id, name, registryOrder = Number.MAX_SAFE_INTEGER, ...metadata } = manifest;
  // The llm checkout may be named LLM on Windows.
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(id) ||
      id.toLowerCase() !== dir.name.toLowerCase() || definitions.has(id) || id in Object.prototype ||
      typeof name !== 'string' || !name.trim() || !Number.isSafeInteger(registryOrder)) {
    throw new Error('Invalid module identity, name or registryOrder: ' + path);
  }
  for (const key of ['files', 'styles', 'dependencies', 'sharedFiles']) {
    if (!(key in metadata)) continue;
    if (!Array.isArray(metadata[key]) || metadata[key].some(value => typeof value !== 'string' || !value)) {
      throw new Error('Invalid ' + key + ': ' + path);
    }
  }
  const { launcher, backgroundEntry, options } = metadata;
  if (launcher && !launcher.page) throw new Error(id + ': missing launcher.page');
  if (launcher || backgroundEntry) {
    const entries = [launcher?.page, launcher?.icon, backgroundEntry, options?.fragment,
      options?.style, options?.script, ...(options?.scripts || []), ...(options?.styles || [])];
    for (const file of entries.filter(Boolean)) {
      if (typeof file !== 'string' || !/^[\w.-]+(?:\/[\w.-]+)*$/.test(file) ||
          file.split('/').includes('..') || !statSync(join(modulesDir, dir.name, file)).isFile()) {
        throw new Error(id + ': invalid entry ' + file);
      }
    }
    metadata.files = [...new Set([...(metadata.files || []), ...entries.filter(Boolean)])];
    if (launcher && !metadata.page) metadata.page = {fragment: launcher.page};
  }
  definitions.set(id, { registryOrder, data: { label: name, ...metadata } });
}

const ids = [...definitions.keys()].sort().sort((a, b) =>
  definitions.get(a).registryOrder - definitions.get(b).registryOrder);
if (!ids.length) throw new Error('No module manifests found');
const lines = ids.map(id => {
  const { data } = definitions.get(id);
  for (const dep of data.dependencies || []) {
    if (!definitions.has(dep)) throw new Error(id + ': missing dependency ' + dep);
  }
  return '    ' + JSON.stringify(id) + ': ' + JSON.stringify(data);
});
const source = readFileSync(registry, 'utf8');
const from = source.indexOf(start);
const to = source.indexOf(end);
if (from < 0 || to <= from || from !== source.lastIndexOf(start) || to !== source.lastIndexOf(end)) {
  throw new Error('Expected one generated registry block');
}
const newline = source.includes('\r\n') ? '\r\n' : '\n';
const block = [start, '  const MODULES = Object.freeze({', lines.join(',' + newline), '  });', end].join(newline);
const output = source.slice(0, from) + block + source.slice(to + end.length);
if (output !== source) {
  if (process.argv.includes('--check')) throw new Error('Registry is stale. Run node scripts/generate-module-registry.mjs');
  writeFileSync(registry, output);
}
console.log('Module registry up to date: ' + ids.length + ' modules');
