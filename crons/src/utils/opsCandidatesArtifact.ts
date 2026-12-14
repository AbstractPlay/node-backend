'use strict';

import { GetObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import {
    OPS_CANDIDATES_INGEST_KEY,
    type OpsCandidatesIngestArtifact,
} from '../ingest/opsCandidatesIngest.js';

export async function tryGetOpsCandidatesIngestArtifact(
    s3: S3Client,
    opsBucket: string,
): Promise<OpsCandidatesIngestArtifact | undefined> {
    try {
        const response = await s3.send(new GetObjectCommand({
            Bucket: opsBucket,
            Key: OPS_CANDIDATES_INGEST_KEY,
        }));
        const body = await response.Body?.transformToString();
        if (body === undefined || body.length === 0) {
            return undefined;
        }
        return JSON.parse(body) as OpsCandidatesIngestArtifact;
    } catch (err) {
        const code = (err as { name?: string }).name;
        if (code === 'NoSuchKey' || code === 'NotFound') {
            return undefined;
        }
        throw err;
    }
}