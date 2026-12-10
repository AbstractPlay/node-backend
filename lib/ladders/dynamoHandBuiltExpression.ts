/**
 * Cheap static checks for {@link https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.ConditionExpressions.html ConditionExpression}
 * strings we assemble in code. Not a full parser — catches join/assembly mistakes before TransactWrite.
 */
export function lintHandBuiltDynamoConditionExpression(expression: string): void {
  const checks: Array<[RegExp, string]> = [
    [/\s\+/, 'arithmetic + is not allowed in ConditionExpression'],
    [/if_not_exists/i, 'use attribute_not_exists in ConditionExpression, not if_not_exists'],
    [/\(\s*AND\b/i, 'stray AND immediately after ( — string assembly bug'],
    [/\bAND\s+OR\b/i, 'AND OR sequence — OR clauses must not be split with .join(" AND ")'],
    [/\bOR\s+AND\b/i, 'OR AND sequence — OR clauses must not be split with .join(" AND ")'],
    [/\bAND\s+AND\b/i, 'duplicate AND'],
  ];
  for (const [pattern, message] of checks) {
    if (pattern.test(expression)) {
      throw new Error(`Invalid hand-built ConditionExpression (${message}): ${expression}`);
    }
  }
  let depth = 0;
  for (const ch of expression) {
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
    }
    if (depth < 0) {
      throw new Error(`Unbalanced parentheses in ConditionExpression: ${expression}`);
    }
  }
  if (depth !== 0) {
    throw new Error(`Unbalanced parentheses in ConditionExpression: ${expression}`);
  }
}

/** Literals used in ladder TransactWrite / Update conditions — keep in sync when adding new ones. */
export function ladderHandBuiltConditionExpressions(): string[] {
  return [
    'membershipStatus = :active AND activeLadderGameCount < :max',
    'attribute_not_exists(pk)',
    'membershipStatus = :active',
    'attribute_not_exists(openLadderGameCount) OR openLadderGameCount = :zero',
    'openLadderGameCount >= :one',
    'activeLadderGameCount > :zero',
    'attribute_not_exists(settled) OR settled = :f',
    '#slot > :zero',
  ];
}