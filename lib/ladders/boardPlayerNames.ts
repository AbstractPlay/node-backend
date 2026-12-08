import { BatchGetCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { hasRegisteredDisplayName, placeholderUserDisplayName } from '../userDisplayName.js';

export async function batchResolveLadderBoardDisplayNames(
  client: DynamoDBDocumentClient,
  tableName: string,
  userIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(userIds.filter((id) => id.length > 0))];
  const result = new Map<string, string>();
  if (unique.length === 0) {
    return result;
  }

  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const response = await client.send(new BatchGetCommand({
      RequestItems: {
        [tableName]: {
          Keys: chunk.map((id) => ({ pk: 'USERS', sk: id })),
          ProjectionExpression: 'sk, #name',
          ExpressionAttributeNames: { '#name': 'name' },
        },
      },
    }));
    for (const item of response.Responses?.[tableName] ?? []) {
      const id = String(item.sk ?? '');
      const name = item.name;
      if (hasRegisteredDisplayName(name)) {
        result.set(id, String(name).trim());
      }
    }
  }

  const missingHumans = unique.filter((id) => !result.has(id));
  for (let i = 0; i < missingHumans.length; i += 100) {
    const chunk = missingHumans.slice(i, i + 100);
    const response = await client.send(new BatchGetCommand({
      RequestItems: {
        [tableName]: {
          Keys: chunk.map((id) => ({ pk: 'BOT', sk: id })),
          ProjectionExpression: 'sk, #name',
          ExpressionAttributeNames: { '#name': 'name' },
        },
      },
    }));
    for (const item of response.Responses?.[tableName] ?? []) {
      const id = String(item.sk ?? '');
      const name = item.name;
      if (typeof name === 'string' && name.trim() !== '') {
        result.set(id, name.trim());
      }
    }
  }

  for (const id of unique) {
    if (!result.has(id)) {
      result.set(id, placeholderUserDisplayName(id));
    }
  }
  return result;
}