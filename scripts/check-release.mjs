import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

export function assertReleaseSource(pkg, source) {
  if (pkg.private === true) throw new Error('package.json 不得是 private package。');
  if (pkg.name !== 'greasyfork-mcp') throw new Error('套件名稱與預期不符。');
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(pkg.version)) throw new Error('發布版本必須是穩定的 semver，例如 1.0.0。');
  if (pkg.repository?.url !== 'git+https://github.com/vanisoul/greasyfork-mcp.git') throw new Error('repository.url 必須指向正式 GitHub repository。');
  if (source.ref) {
    if (source.ref !== `refs/tags/v${pkg.version}`) throw new Error('發布 Tag 必須為 v 加上 package.json 的版本。');
    if (source.head !== source.sha) throw new Error('Checkout commit 與 workflow 來源 SHA 不符。');
    if (!source.onMain) throw new Error('發布 Tag 的 commit 必須已合併至 origin/main。');
  } else if (source.branch !== 'main') throw new Error('本機發布必須先切換至 main。');
}

async function main() {
  const root = resolve(process.env.RELEASE_SOURCE_DIR || fileURLToPath(new URL('../', import.meta.url)));
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const manual = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  if(manual && (process.env.GITHUB_REF !== 'refs/heads/main' || process.env.GITHUB_REPOSITORY !== 'vanisoul/greasyfork-mcp')) throw new Error('手動發布只接受正式 repository 的 main workflow。');
  const ref = manual ? 'refs/tags/' + process.env.RELEASE_TAG : process.env.GITHUB_REF;
  const head = git('rev-parse', 'HEAD');
  let onMain = false;
  if (ref) {
    try {
      git('merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/main');
      onMain = true;
    } catch { /* fetch-depth: 0 必須取得 main 歷史，否則拒絕發布。 */ }
  }
  const tagSha = ref?.startsWith('refs/tags/') ? git('rev-parse', '--verify', ref + '^{commit}') : undefined;
  if(ref && tagSha !== head) throw new Error('Checkout 必須精確對應指定 Tag，不接受 main 的不同 commit。');
  assertReleaseSource(pkg, { ref, branch: git('branch', '--show-current'), head, sha: manual ? tagSha : process.env.GITHUB_SHA, onMain });
  console.log(`發布來源驗證通過：${pkg.name}@${pkg.version}，來源 ${ref ?? 'main'}。`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
