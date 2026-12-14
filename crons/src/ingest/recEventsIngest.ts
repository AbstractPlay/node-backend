'use strict';

import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { RECOMMENDS_PK_PREFIX, type RawDdbItem } from '../utils/recAnalytics.js';

export const REC_EVENTS_INGEST_KEY = 'recommendations/analytics/ingest/latest.json';

export type RecEventsIngestArtifact = {
    generatedAt: string;
    exportUid: string;
    exportAsOf: string;
    eventCount: number;
    events: RawDdbItem[];
};

export type RecEventsIngestState = {
    events: RawDdbItem[];
};

export function createRecEventsIngestState(): RecEventsIngestState {
    return { events: [] };
}

const REC_EVENT_ITEM_KEYS = new Set([
    'pk',
    'sk',
    'event',
    'batchId',
    'surface',
    'tier',
    'metaGame',
    'position',
    'reasonType',
    'gameIds',
    'reasons',
    'expiresAt',
]);

/**
 * Collect recommendation impression rows during the unified dump stream.
 * No DynamoDB scan — `records-rec-analytics` reads the written artifact.
 */
export function ingestRecEventsDumpItem(state: RecEventsIngestState, item: Record<string, unknown>): void {
    const pk = item.pk;
    if (typeof pk !== 'string' || !pk.startsWith(RECOMMENDS_PK_PREFIX)) {
        return;
    }
    if (typeof item.sk !== 'string' || item.sk.length === 0) {
        return;
    }
    const row: RawDdbItem = {};
    for (const key of REC_EVENT_ITEM_KEYS) {
        if (key in item) {
            (row as Record<string, unknown>)[key] = item[key];
        }
    }
    state.events.push(row);
}

export function buildRecEventsIngestArtifact(
    state: RecEventsIngestState,
    params: { exportUid: string; exportAsOf: string; generatedAt?: string },
): RecEventsIngestArtifact {
    return {
        generatedAt: params.generatedAt ?? new Date().toISOString(),
        exportUid: params.exportUid,
        exportAsOf: params.exportAsOf,
        eventCount: state.events.length,
        events: state.events,
    };
}

export async function writeRecEventsIngestArtifact(
    s3: S3Client,
    bucket: string,
    artifact: RecEventsIngestArtifact,
): Promise<number> {
    const body = JSON.stringify(artifact);
    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: REC_EVENTS_INGEST_KEY,
        Body: body,
        ContentType: 'application/json',
    }));
    return Buffer.byteLength(body, 'utf8');
}