import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveFailureCause, sentence } from '../../web/messages.ts';

for (const [reason, expected] of [
  ['Missing file', 'Missing file.'],
  ['The file no longer exists.', 'The file no longer exists.'],
  ['  Is the disk full?  ', 'Is the disk full?'],
  ['Stop!', 'Stop!'],
  ['Loading…', 'Loading…'],
  ['Section “Intro” was not found.', 'Section “Intro” was not found.'],
  ['He said “stop.”', 'He said “stop.”'],
  ['(See the log.)', '(See the log.)'],
  ['', 'The cause is unknown.'],
]) {
  test(`sentence() ends "${reason}" with one punctuation mark`, () => {
    assert.equal(sentence(reason!), expected);
  });
}

for (const [code, expected] of [
  ['EACCES', 'You do not have permission to write this file.'],
  ['EPERM', 'You do not have permission to write this file.'],
  ['EROFS', 'You do not have permission to write this file.'],
  ['ENOENT', 'The folder of this file no longer exists.'],
  ['ENOSPC', 'The disk is full.'],
  ['EDQUOT', 'The disk is full.'],
]) {
  test(`a failed save with ${code} names its cause in plain words`, () => {
    assert.equal(saveFailureCause(code!, `${code}: raw message`), expected);
  });
}

test('other save failures keep the message of the server without its code', () => {
  assert.equal(
    saveFailureCause('EIO', 'EIO: i/o error, write'),
    'i/o error, write.',
  );
  assert.equal(
    saveFailureCause('', 'Document exceeds the 2 MiB limit.'),
    'Document exceeds the 2 MiB limit.',
  );
  assert.equal(saveFailureCause('constructor', 'Failed'), 'Failed.');
});
