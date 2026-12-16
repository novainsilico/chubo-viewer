// Plain error text that the session, the transport, and the app compose.

// Ends a reason with a period, unless it already ends with a punctuation mark,
// so that a composed message never shows two periods in a row.
export function sentence(reason: string): string {
  const text = reason.trim();
  if (!text) return 'The cause is unknown.';
  return /[.!?…]['"’”)\]]*$/.test(text) ? text : `${text}.`;
}

const permission = 'You do not have permission to write this file.';
const saveCauses = new Map([
  ['EACCES', permission],
  ['EPERM', permission],
  ['EROFS', permission],
  ['ENOENT', 'The folder of this file no longer exists.'],
  ['ENOSPC', 'The disk is full.'],
  ['EDQUOT', 'The disk is full.'],
]);
// The cause of a failed save in plain words, from the file system error code
// that the server reports, and otherwise from its message.
export function saveFailureCause(code: string, message: string): string {
  return (
    saveCauses.get(code) ??
    // A Node message starts with its code, for example "EIO: i/o error".
    sentence(message.replace(/^E[A-Z\d]+:\s*/, ''))
  );
}
