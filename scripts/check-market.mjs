import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// 市场解析的是仓库根的已提交版本，不是 dist、工作区或某个 Release 附件。
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const [previous] = process.argv.slice(2)
assert.match(previous ?? '', /^[0-9a-f]{40}$/, '用法：node scripts/check-market.mjs <上次公开提交的完整 SHA>')
assert.equal(git('rev-parse', '--show-prefix'), '', '请在独立仓库根目录执行')
const head = git('rev-parse', 'HEAD')
const file = path => git('show', `${head}:${path}`)
const published = JSON.parse(git('show', `${previous}:package.json`))
const pkg = JSON.parse(file('package.json'))
const lock = JSON.parse(file('npm-shrinkwrap.json'))

function stable(version) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Git 稳定渠道只发布 X.Y.Z')
  const parts = version.split('.').map(Number)
  assert.ok(parts.every(Number.isSafeInteger), '版本号超出安全整数范围')
  return parts
}

for (const manifest of [published, pkg]) {
  assert.equal(manifest.name, 'ohmydsh', '不能更改已安装包名')
  assert.equal(manifest.repository?.url, 'git+https://github.com/LanS10t/Oh-My-DSH.git', '与已收录仓库不符')
  assert.equal(manifest.dsh?.bundle?.patch, './profiles/headless.yml', '组合包入口不符')
  assert.equal(manifest.private, true, '保留 npm 防误发布保护')
}
const from = stable(published.version)
const to = stable(pkg.version)
const changed = to.findIndex((part, i) => part !== from[i])
assert.ok(changed >= 0 && to[changed] > from[changed], `版本必须高于 ${published.version}`)
// 不能用另一条历史上的较低版本替代真正的公开基线。
git('merge-base', '--is-ancestor', previous, head)
for (const entry of [lock, lock.packages['']]) {
  assert.equal(entry.name, pkg.name)
  assert.equal(entry.version, pkg.version, '请同步 npm-shrinkwrap.json 版本')
}
assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies)
assert.equal(pkg.main, './src/plugin.mjs')
assert.ok(file(pkg.main.slice(2)), '缺少插件实现')
assert.ok(file(pkg.dsh.bundle.patch.slice(2)), '缺少组合包清单')
assert.ok(file('src/terminal.mjs').includes(`Oh-My-DSH ${pkg.version} ·`), '/omp-status 版本未同步')
console.log(`${pkg.name} ${published.version} → ${pkg.version} · ${head} · Git 清单预检通过`)
