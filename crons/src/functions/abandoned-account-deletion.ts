'use strict';

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import type { Handler } from 'aws-lambda';
import {
  inactiveBeforeMsFromEnv,
  buildOpenChallengeInvolvementUserIds,
  runAbandonedAccountDeletionForUser,
} from '@backend/lib/abandonedAccountDeletion.js';
import {
  collectAbandonedAccountDeletionCandidatesFromDump,
  findLatestDumpUid,
  listDumpBucketObjects,
} from '../utils/dumpExport.js';
import { isBotIdOnTable } from '@backend/lib/participants.js';
import { tryGetOpsCandidatesIngestArtifact } from '../utils/opsCandidatesArtifact.js';
import type { AbandonedAccountDumpCandidate } from '@backend/lib/abandonedAccountDumpCandidates.js';

const REGION = 'us-east-1';
const OPS_BUCKET = 'private-ops-153672715141-us-east-1-an';
const DEFAULT_BATCH_SIZE = 25;

type Summary = {
  enabled: boolean;
  dryRun: boolean;
  exportUid: string;
  candidates: number;
  processed: number;
  deleted: number;
  skipped: Record<string, number>;
  deletedUsers: string[];
  errors: { userId: string; message: string }[];
  candidateSource: 'ops-artifact' | 'dump-scan-fallback';
};

export const handler: Handler = async () => {
  const enabled = process.env.ABANDONED_ACCOUNT_DELETE_ENABLED === 'true';
  const dryRun = process.env.ABANDONED_ACCOUNT_DELETE_DRY_RUN !== 'false';
  const tableName = process.env.ABSTRACT_PLAY_TABLE;
  const userPoolId = process.env.USERPOOL_ID;
  const feedbackTable = process.env.FEEDBACK_TABLE;

  const summary: Summary = {
    enabled,
    dryRun,
    exportUid: '',
    candidates: 0,
    processed: 0,
    deleted: 0,
    skipped: {},
    deletedUsers: [],
    errors: [],
    candidateSource: 'ops-artifact',
  };

  if (!enabled) {
    console.log('abandoned-account-deletion: disabled (ABANDONED_ACCOUNT_DELETE_ENABLED != true)');
    return summary;
  }
  if (!tableName) {
    throw new Error('ABSTRACT_PLAY_TABLE is required');
  }
  if (!userPoolId && !dryRun) {
    throw new Error('USERPOOL_ID is required when not in dry-run mode');
  }

  const batchSize = Number(process.env.ABANDONED_ACCOUNT_DELETE_BATCH_SIZE ?? DEFAULT_BATCH_SIZE);
  const inactiveBeforeMs = inactiveBeforeMsFromEnv();

  const s3 = new S3Client({ region: REGION });
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

  let dumpCandidates: AbandonedAccountDumpCandidate[];
  const artifact = await tryGetOpsCandidatesIngestArtifact(s3, OPS_BUCKET);
  if (artifact !== undefined) {
    dumpCandidates = artifact.abandonedAccountDeletion.candidates;
    summary.exportUid = artifact.exportUid;
    summary.candidateSource = 'ops-artifact';
    console.log(
      `abandoned-account-deletion: ${dumpCandidates.length} candidates from ops ingest artifact `
          + `(export ${artifact.exportUid})`,
    );
  } else {
    summary.candidateSource = 'dump-scan-fallback';
    const allContents = await listDumpBucketObjects(s3);
    const uid = findLatestDumpUid(allContents);
    summary.exportUid = uid;
    const dumpResult = await collectAbandonedAccountDeletionCandidatesFromDump(
      s3,
      allContents,
      uid,
      inactiveBeforeMs,
    );
    dumpCandidates = dumpResult.candidates;
    console.log(
      `abandoned-account-deletion: ops artifact missing; `
          + `${dumpCandidates.length} dump candidates from export ${uid}`,
    );
  }

  summary.candidates = dumpCandidates.length;
  console.log(
    `abandoned-account-deletion: ${dumpCandidates.length} candidates from export ${summary.exportUid}`,
  );

  console.log('abandoned-account-deletion: loading open-challenge involvement index (live DDB)');
  const openChallengeInvolvedUserIds = await buildOpenChallengeInvolvementUserIds(ddb, tableName);
  console.log(
    `abandoned-account-deletion: ${openChallengeInvolvedUserIds.size} user ids on open challenges / REALSTANDING`,
  );

  const bumpSkip = (reason: string) => {
    summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1;
  };

  for (const candidate of dumpCandidates.slice(0, batchSize)) {
    summary.processed += 1;
    const { userId } = candidate;
    try {
      if (await isBotIdOnTable(ddb, tableName, userId)) {
        bumpSkip('bot');
        continue;
      }

      const result = await runAbandonedAccountDeletionForUser(ddb, tableName, userId, {
        inactiveBeforeMs,
        userPoolId,
        dryRun,
        feedbackTableName: feedbackTable,
        openChallengeInvolvedUserIds,
      });

      if (result.status === 'deleted') {
        summary.deleted += 1;
        summary.deletedUsers.push(userId);
        console.log(`abandoned-account-deletion: ${dryRun ? 'would delete' : 'deleted'} ${userId}`, result.detach);
      } else {
        bumpSkip(result.reason);
      }
    } catch (error) {
      bumpSkip('error');
      summary.errors.push({
        userId,
        message: error instanceof Error ? error.message : String(error),
      });
      console.error(`abandoned-account-deletion: error for ${userId}`, error);
    }
  }

  console.log('abandoned-account-deletion summary', summary);
  return summary;
};