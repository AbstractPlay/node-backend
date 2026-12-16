'use strict';

import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import {
    planIncludesAllBuilders,
    RECORDS_CORE_BUILDERS,
    RECORDS_TIMING_BUILDERS,
    type DumpIngestBuilderId,
    type ResolvedIngestPlan,
} from '../ingest/ingestPlan.js';

export const INGEST_STATUS_KEY = 'internal/ingest-status.json';

export type IngestStatus = {
    exportUid: string;
    exportAsOf: string;
    coreCompletedAt: string | null;
    timingCompletedAt: string | null;
    lastBuildersCompleted?: DumpIngestBuilderId[];
};

export type S3ObjectHead = {
    lastModifiedMs: number;
};

export function mergeIngestStatusUpdate(
    prev: IngestStatus | null,
    params: {
        exportUid: string;
        exportAsOf: string;
        plan: ResolvedIngestPlan;
        completedAtIso: string;
    },
): IngestStatus {
    const sameExport = prev !== null && prev.exportUid === params.exportUid;
    const status: IngestStatus = {
        exportUid: params.exportUid,
        exportAsOf: params.exportAsOf,
        coreCompletedAt: sameExport ? prev.coreCompletedAt : null,
        timingCompletedAt: sameExport ? prev.timingCompletedAt : null,
        lastBuildersCompleted: [...params.plan.builders],
    };

    if (planIncludesAllBuilders(params.plan, RECORDS_CORE_BUILDERS)) {
        status.coreCompletedAt = params.completedAtIso;
    }
    if (planIncludesAllBuilders(params.plan, RECORDS_TIMING_BUILDERS)) {
        status.timingCompletedAt = params.completedAtIso;
    }

    return status;
}

export async function readIngestStatus(s3: S3Client, bucket: string): Promise<IngestStatus | null> {
    try {
        const response = await s3.send(new GetObjectCommand({
            Bucket: bucket,
            Key: INGEST_STATUS_KEY,
        }));
        const body = await response.Body?.transformToString();
        if (body === undefined || body.length === 0) {
            return null;
        }
        return JSON.parse(body) as IngestStatus;
    } catch (err) {
        const code = (err as { name?: string }).name;
        if (code === 'NoSuchKey' || code === 'NotFound') {
            return null;
        }
        throw err;
    }
}

export async function writeIngestStatus(
    s3: S3Client,
    bucket: string,
    status: IngestStatus,
): Promise<void> {
    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: INGEST_STATUS_KEY,
        Body: JSON.stringify(status, null, 2),
        ContentType: 'application/json',
    }));
}

export async function updateIngestStatusAfterRecordsPass(
    s3: S3Client,
    bucket: string,
    params: {
        exportUid: string;
        exportAsOf: string;
        plan: ResolvedIngestPlan;
        completedAtIso?: string;
    },
): Promise<IngestStatus> {
    const prev = await readIngestStatus(s3, bucket);
    const completedAtIso = params.completedAtIso ?? new Date().toISOString();
    const status = mergeIngestStatusUpdate(prev, {
        ...params,
        completedAtIso,
    });
    await writeIngestStatus(s3, bucket, status);
    console.log(
        `Wrote ${INGEST_STATUS_KEY} export ${status.exportUid} `
            + `(core ${status.coreCompletedAt ?? 'pending'}, timing ${status.timingCompletedAt ?? 'pending'})`,
    );
    return status;
}

export async function headS3Object(
    s3: S3Client,
    bucket: string,
    key: string,
): Promise<S3ObjectHead> {
    const response = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const lastModifiedMs = response.LastModified?.getTime();
    if (lastModifiedMs === undefined) {
        throw new Error(`HeadObject ${key}: missing LastModified`);
    }
    return { lastModifiedMs };
}

export function assertIngestReadyForSummarize(
    status: IngestStatus | null,
    heads: {
        allJson?: S3ObjectHead;
        mvtimesJson?: S3ObjectHead;
    },
): void {
    if (status === null) {
        throw new Error(`Summarize blocked: missing ${INGEST_STATUS_KEY}`);
    }
    if (status.coreCompletedAt === null) {
        throw new Error(
            `Summarize blocked: core ingest incomplete for export ${status.exportUid} (no coreCompletedAt)`,
        );
    }
    if (status.timingCompletedAt === null) {
        throw new Error(
            `Summarize blocked: timing ingest incomplete for export ${status.exportUid} (no timingCompletedAt)`,
        );
    }

    const timingMs = Date.parse(status.timingCompletedAt);
    if (!Number.isFinite(timingMs)) {
        throw new Error(`Summarize blocked: invalid timingCompletedAt "${status.timingCompletedAt}"`);
    }

    const mvtimes = heads.mvtimesJson;
    if (mvtimes === undefined) {
        throw new Error('Summarize blocked: mvtimes.json missing');
    }
    if (mvtimes.lastModifiedMs + 1000 < timingMs) {
        throw new Error(
            `Summarize blocked: mvtimes.json older than timing ingest `
                + `(mvtimes ${new Date(mvtimes.lastModifiedMs).toISOString()}, `
                + `timingCompletedAt ${status.timingCompletedAt})`,
        );
    }

    const allJson = heads.allJson;
    if (allJson === undefined) {
        throw new Error('Summarize blocked: ALL.json missing');
    }
    const coreMs = Date.parse(status.coreCompletedAt);
    if (Number.isFinite(coreMs) && allJson.lastModifiedMs + 1000 < coreMs) {
        throw new Error(
            `Summarize blocked: ALL.json older than core ingest `
                + `(ALL ${new Date(allJson.lastModifiedMs).toISOString()}, `
                + `coreCompletedAt ${status.coreCompletedAt})`,
        );
    }
}