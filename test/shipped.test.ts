import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/config.ts';
import { isRelease, localDate, parseMergedPrs, planShipped, releaseLabel, releasedNumbers, releasesToMark, type MergedPr } from '../src/shipped.ts';
import { make } from './helpers.ts';

const config = parseConfig({ me: { github: 'octo-me' }, github_owners: { 'markets-org': 'cmm', 'shop-org': 'dreamon' } });

function pr(number: number, title: string, extra: Partial<MergedPr> = {}): MergedPr {
  return { url: `https://github.com/markets-org/app/pull/${number}`, title, repo: 'markets-org/app', merged: '2026-12-15', body: '', ...extra };
}

test('merged pull requests are parsed and dated in local time', () => {
  const noon = new Date(2026, 11, 15, 12, 0, 0).toISOString();
  const prs = parseMergedPrs([
    { url: 'https://github.com/markets-org/app/pull/7', title: 'fix: bond prices', closedAt: noon, repository: { nameWithOwner: 'markets-org/app' }, body: 'text' },
    { url: 'https://github.com/markets-org/app/pull/8', title: 'no date', repository: { nameWithOwner: 'markets-org/app' } },
    { url: 'https://github.com/markets-org/app/pull/9', title: 'bad date', closedAt: 'never', repository: { nameWithOwner: 'markets-org/app' } },
    'junk',
  ]);
  assert.deepEqual(prs, [{ url: 'https://github.com/markets-org/app/pull/7', title: 'fix: bond prices', repo: 'markets-org/app', merged: '2026-12-15', body: 'text' }]);
  assert.deepEqual(parseMergedPrs({}), []);
  assert.equal(localDate('nope'), null);
});

test('release and merge pull requests are told apart from changes', () => {
  for (const title of ['release(prod): console dealbook (#762)', 'rel(prod): sign-in fix (#988)', 'Promote the tracker to prod: #581', 'Merge branch main into prod']) {
    assert.equal(isRelease(title), true, title);
  }
  for (const title of ['feat(crm): saved views', 'fix(api): relay removed', 'docs: release notes for December']) {
    assert.equal(isRelease(title), false, title);
  }
});

test('a release names the changes it carried, from the title first', () => {
  assert.deepEqual(releasedNumbers(pr(764, 'release(prod): Console Dealbook (#762)', { body: 'predates #760' })), [762]);
  assert.deepEqual(releasedNumbers(pr(745, 'release(prod): crm fields', { body: 'Carries #719, #741 and #744. See #745.' })), [719, 741, 744]);
  assert.deepEqual(releasedNumbers(pr(800, 'release(prod): nothing named')), []);
});

test('each merged change becomes one done item of the user\'s own, once', () => {
  const known = make({ source: 'github', source_ref: 'https://github.com/markets-org/app/pull/1' });
  const linked = make({}, { pr: 'https://github.com/markets-org/app/pull/2' });
  const plan = planShipped(
    config,
    [
      pr(1, 'review someone asked for'),
      pr(2, 'fix that an ask already links'),
      pr(3, 'feat(crm): saved views'),
      pr(3, 'feat(crm): saved views'),
      pr(4, 'release(prod): saved views (#3)', { merged: '2026-12-16' }),
      pr(5, 'chore: side project', { repo: 'someone-else/toy', url: 'https://github.com/someone-else/toy/pull/5' }),
    ],
    [known, linked],
  );
  assert.equal(plan.known, 2);
  assert.deepEqual(plan.unmapped, ['someone-else/toy']);
  assert.deepEqual(plan.releases, [{ pr: 'https://github.com/markets-org/app/pull/3', released: '2026-12-16' }]);
  assert.deepEqual(plan.create, [
    {
      merged: '2026-12-15',
      input: { org: 'cmm', ask: 'feat(crm): saved views', lane: 'mine', status: 'done', source: 'github', source_ref: 'https://github.com/markets-org/app/pull/3', pr: 'https://github.com/markets-org/app/pull/3', repo: 'app' },
    },
  ]);
});

test('an item is marked released once, with the earliest release date', () => {
  const shipped = make({}, { pr: 'https://github.com/markets-org/app/pull/3' });
  const already = make({}, { pr: 'https://github.com/markets-org/app/pull/4', version: releaseLabel('2026-12-01') });
  const unrelated = make({});
  const marks = releasesToMark(
    [shipped, already, unrelated],
    [
      { pr: 'https://github.com/markets-org/app/pull/3', released: '2026-12-18' },
      { pr: 'https://github.com/markets-org/app/pull/3', released: '2026-12-16' },
      { pr: 'https://github.com/markets-org/app/pull/4', released: '2026-12-16' },
    ],
  );
  assert.deepEqual(marks.map((mark) => [mark.item.id, mark.released]), [[shipped.id, '2026-12-16']]);
  assert.equal(releaseLabel('2026-12-16'), 'released 2026-12-16');
});
