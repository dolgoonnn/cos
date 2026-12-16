import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { discoverRepos, scanGit, summarizeScan } from '../src/gitscan.ts';
import { localToday } from '../src/dates.ts';
import { make } from './helpers.ts';

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
}

/** A repo with an origin, plus worktrees in each leftover state. */
function fixture(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cos-git-')));
  const origin = join(root, 'origin.git');
  const repo = join(root, 'work', 'shop');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'ignore' });
  const commit = (cwd: string, file: string): void => {
    writeFileSync(join(cwd, file), file);
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-q', '-m', `add ${file}`);
  };
  git(repo, 'checkout', '-q', '-b', 'main');
  commit(repo, 'a.txt');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'remote', 'set-head', 'origin', 'main');

  git(repo, 'worktree', 'add', '-q', '-b', 'feat/dirty', join(root, 'work', 'wt-dirty'));
  git(join(root, 'work', 'wt-dirty'), 'push', '-q', '-u', 'origin', 'feat/dirty');
  writeFileSync(join(root, 'work', 'wt-dirty', 'scratch.txt'), 'x');

  git(repo, 'worktree', 'add', '-q', '-b', 'feat/unpushed', join(root, 'work', 'wt-unpushed'));
  commit(join(root, 'work', 'wt-unpushed'), 'b.txt');

  git(repo, 'worktree', 'add', '-q', '-b', 'feat/merged', join(root, 'work', 'wt-merged'));

  git(repo, 'worktree', 'add', '-q', '-b', 'feat/clean', join(root, 'work', 'wt-clean'));
  commit(join(root, 'work', 'wt-clean'), 'c.txt');
  git(join(root, 'work', 'wt-clean'), 'push', '-q', '-u', 'origin', 'feat/clean');

  git(repo, 'tag', '-a', 'v1.0.0', '-m', 'release');
  git(repo, 'tag', '-a', 'v1.0.1', '-m', 'release');
  return join(root, 'work');
}

test('the scan finds each kind of leftover and links owned ones', () => {
  const root = fixture();
  const today = localToday();
  assert.deepEqual(discoverRepos(root, 'Tester', '2000-01-01'), [join(root, 'shop')]);
  assert.deepEqual(discoverRepos(root, 'Somebody Else', '2000-01-01'), []);
  assert.deepEqual(discoverRepos(join(root, 'missing'), 'Tester', '2000-01-01'), []);

  const owner = make({ worktree: 'wt-dirty' });
  const release = make({ kind: 'release', repo: 'shop', version: 'v1.0.0' });
  const scan = scanGit(root, 'Tester', 30, today, [owner, release]);
  const byBranch = new Map(scan.worktrees.map((worktree) => [worktree.branch, worktree]));

  assert.equal(scan.repos, 1);
  assert.deepEqual([...byBranch.keys()].sort(), ['feat/dirty', 'feat/merged', 'feat/unpushed']); // clean and pushed is not a leftover
  assert.equal(byBranch.get('feat/dirty')?.dirty, 1);
  assert.equal(byBranch.get('feat/dirty')?.item, owner.id);
  assert.equal(byBranch.get('feat/unpushed')?.unpushed, 1);
  assert.equal(byBranch.get('feat/unpushed')?.pushed, false);
  assert.equal(byBranch.get('feat/unpushed')?.item, null);
  assert.equal(byBranch.get('feat/merged')?.merged, true);
  assert.deepEqual(scan.tags.map((tag) => [tag.tag, tag.item]), [['v1.0.0', release.id], ['v1.0.1', null]]);
  assert.deepEqual(summarizeScan(scan), { repos: 1, dirty: 1, unpushed: 1, merged: 1, unowned: 1, untracked_tags: 1 });
});
