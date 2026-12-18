import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  type DynamoDBDocumentClient,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';

export type PlayerNoteItem = {
  pk: string;
  sk: string;
  note: string;
};

export function playerNotePk(ownerUserId: string): string {
  return `PLAYERNOTE#${ownerUserId}`;
}

async function queryAllItems(
  client: DynamoDBDocumentClient,
  params: QueryCommandInput,
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      ...params,
      ExclusiveStartKey: lastKey,
    }));
    if (result.Items) {
      items.push(...result.Items);
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

export async function listPlayerNoteSubjectIds(
  client: DynamoDBDocumentClient,
  tableName: string,
  ownerUserId: string,
): Promise<string[]> {
  const items = await queryAllItems(client, {
    TableName: tableName,
    KeyConditionExpression: '#pk = :pk',
    ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
    ExpressionAttributeValues: { ':pk': playerNotePk(ownerUserId) },
    ProjectionExpression: '#sk',
  });
  return items
    .map((item) => item.sk)
    .filter((sk): sk is string => typeof sk === 'string' && sk.length > 0);
}

export async function getPlayerNote(
  client: DynamoDBDocumentClient,
  tableName: string,
  ownerUserId: string,
  subjectId: string,
): Promise<string | null> {
  const data = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk: playerNotePk(ownerUserId), sk: subjectId },
    ProjectionExpression: 'note',
  }));
  const note = data.Item?.note;
  return typeof note === 'string' && note.length > 0 ? note : null;
}

export async function putPlayerNote(
  client: DynamoDBDocumentClient,
  tableName: string,
  ownerUserId: string,
  subjectId: string,
  note: string,
): Promise<void> {
  const item: PlayerNoteItem = {
    pk: playerNotePk(ownerUserId),
    sk: subjectId,
    note,
  };
  await client.send(new PutCommand({
    TableName: tableName,
    Item: item,
  }));
}

export async function deletePlayerNote(
  client: DynamoDBDocumentClient,
  tableName: string,
  ownerUserId: string,
  subjectId: string,
): Promise<void> {
  await client.send(new DeleteCommand({
    TableName: tableName,
    Key: { pk: playerNotePk(ownerUserId), sk: subjectId },
  }));
}

export async function isKnownPlayerSubject(
  client: DynamoDBDocumentClient,
  tableName: string,
  subjectId: string,
): Promise<boolean> {
  const [users, bot] = await Promise.all([
    client.send(new GetCommand({
      TableName: tableName,
      Key: { pk: 'USERS', sk: subjectId },
      ProjectionExpression: 'sk',
    })),
    client.send(new GetCommand({
      TableName: tableName,
      Key: { pk: 'BOT', sk: subjectId },
      ProjectionExpression: 'sk',
    })),
  ]);
  return users.Item !== undefined || bot.Item !== undefined;
}