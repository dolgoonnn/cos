import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, addWorkingDays, daysBetween, isISODate, isWeekend, isoWeek, localToday, weekIndex, weekdayIndex } from '../src/dates.ts';

test('isISODate accepts real dates only', () => {
  assert.equal(isISODate('2026-12-16'), true);
  assert.equal(isISODate('2026-02-30'), false);
  assert.equal(isISODate('2026-1-5'), false);
  assert.equal(isISODate(20261216), false);
  assert.equal(isISODate(null), false);
});

test('addDays and daysBetween cross month and year ends', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(daysBetween('2026-12-16', '2026-12-21'), 5);
  assert.equal(daysBetween('2026-12-21', '2026-12-16'), -5);
});

test('weekdayIndex is Monday-based', () => {
  assert.equal(weekdayIndex('2026-12-14'), 0);
  assert.equal(weekdayIndex('2026-12-16'), 2);
  assert.equal(weekdayIndex('2026-12-20'), 6);
  assert.equal(isWeekend('2026-12-19'), true);
  assert.equal(isWeekend('2026-12-18'), false);
});

test('addWorkingDays skips the weekend', () => {
  assert.equal(addWorkingDays('2026-12-16', 2), '2026-12-18'); // Wed → Fri
  assert.equal(addWorkingDays('2026-12-17', 2), '2026-12-21'); // Thu → Mon
  assert.equal(addWorkingDays('2026-12-18', 2), '2026-12-22'); // Fri → Tue
  assert.equal(addWorkingDays('2026-12-19', 1), '2026-12-21'); // Sat → Mon
  assert.equal(addWorkingDays('2026-12-16', 0), '2026-12-16');
});

test('isoWeek handles year boundaries', () => {
  assert.deepEqual(isoWeek('2026-12-16'), { year: 2026, week: 51 });
  assert.deepEqual(isoWeek('2027-01-01'), { year: 2026, week: 53 });
  assert.deepEqual(isoWeek('2027-01-04'), { year: 2027, week: 1 });
  assert.deepEqual(isoWeek('2024-12-30'), { year: 2025, week: 1 });
});

test('weekIndex changes on Monday', () => {
  assert.equal(weekIndex('2026-12-20'), weekIndex('2026-12-14'));
  assert.equal(weekIndex('2026-12-21'), weekIndex('2026-12-14') + 1);
});

test('localToday formats the local calendar date', () => {
  assert.equal(localToday(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});
