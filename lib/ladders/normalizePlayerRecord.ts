import type { LadderPlayerRecord } from './types.js';

/** Some legacy rows omit `userid`; recover from `sk` (`{ladderId}#{userid}`). */
export function normalizeLadderPlayerRecord(row: LadderPlayerRecord): LadderPlayerRecord {
  if (row.userid !== undefined && row.userid !== '') {
    return row;
  }
  const ladderId = row.ladderId;
  const prefix = ladderId !== undefined && ladderId !== '' ? `${ladderId}#` : '';
  if (prefix.length > 0 && typeof row.sk === 'string' && row.sk.startsWith(prefix)) {
    const userid = row.sk.slice(prefix.length);
    if (userid.length > 0) {
      return { ...row, userid };
    }
  }
  return row;
}