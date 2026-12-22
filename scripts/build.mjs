import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'

const readJSON = file => JSON.parse(readFileSync(file, 'utf8'))
const pkg = readJSON('package.json')
const lock = readJSON('npm-shrinkwrap.json')
for (const [name, version] of Object.entries(pkg.dependencies)) {
  assert.equal(readJSON(`node_modules/${name}/package.json`).version, version)
  assert.equal(lock.packages[`node_modules/${name}`].version, version)
}
for (const entry of Object.values(lock.packages).slice(1)) {
  assert.match(entry.integrity, /^sha512-/)
  assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//)
}
for (const f of readdirSync('src')) execFileSync(process.execPath, ['--check', `src/${f}`])
mkdirSync('dist', { recursive: true })
const [pack] = JSON.parse(execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--json', '--ignore-scripts', '--pack-destination', 'dist']))
for (const file of pack.files) {
  assert.match(file.path, /^(src\/[a-z-]+\.mjs|profiles\/headless\.yml|package\.json|npm-shrinkwrap\.json|LICENSE|LICENSE-MIT|NOTICE|(README(?:\.en)?|MATRIX|UPSTREAM)\.md)$/)
}
assert.ok(pack.files.some(file => './' + file.path === pkg.dsh.bundle.patch))
for (const name of ['LICENSE', 'LICENSE-MIT', 'NOTICE', 'README.md', 'README.en.md']) assert.ok(pack.files.some(file => file.path === name), name)
const artifact = `dist/${pack.filename}`
const sha256 = createHash('sha256').update(readFileSync(artifact)).digest('hex')
writeFileSync(`${artifact}.sha256`, `${sha256}  ${pack.filename}\n`)
console.log(artifact, sha256)
