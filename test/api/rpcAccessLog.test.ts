import { describe, expect, it } from 'vitest';
import { rpcParsKeyList } from '../../lib/api/rpcAccessLog.js';

describe('rpcParsKeyList', () => {
  it('returns sorted keys excluding _clientIp', () => {
    expect(rpcParsKeyList({ gameid: 'x', z: 1, _clientIp: '1.2.3.4' })).toEqual([
      'gameid',
      'z',
    ]);
  });

  it('returns empty for non-objects', () => {
    expect(rpcParsKeyList(null)).toEqual([]);
    expect(rpcParsKeyList(['a'])).toEqual([]);
  });

  it('lists typical submit_move pars keys without values', () => {
    expect(rpcParsKeyList({ id: 'g1', metaGame: 'chess', move: 'e2e4', exploration: [] })).toEqual([
      'exploration',
      'id',
      'metaGame',
      'move',
    ]);
  });
});