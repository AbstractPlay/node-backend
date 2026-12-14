'use strict';

import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';

export const LAYOUT_EVENTS_INGEST_KEY = 'gamemove-layout/ingest/latest.json';

export const LAYOUT_EVT_PK_PREFIX = 'LAYOUTEVT#';

export type LayoutEventDumpRow = {
    pk?: string;
    sk?: string;
    event?: string;
    sessionId?: string;
    layout?: string;
    resolvedFrom?: string;
    storedLayout?: string;
    viewportWidth?: number;
    metaGame?: string;
    ts?: number;
    isLoggedIn?: boolean;
    userHash?: string;
    from?: string;
    to?: string;
};

export type LayoutEventsIngestArtifact = {
    generatedAt: string;
    exportUid: string;
    exportAsOf: string;
    eventCount: number;
    events: LayoutEventDumpRow[];
};

export type LayoutEventsIngestState = {
    events: LayoutEventDumpRow[];
};

const LAYOUT_EVENT_ITEM_KEYS = new Set([
    'pk',
    'sk',
    'event',
    'sessionId',
    'layout',
    'resolvedFrom',
    'storedLayout',
    'viewportWidth',
    'metaGame',
    'ts',
    'isLoggedIn',
    'userHash',
    'from',
    'to',
]);

export function createLayoutEventsIngestState(): LayoutEventsIngestState {
    return { events: [] };
}

/**
 * Collect Game Move layout telemetry during the unified dump stream.
 * Includes logged-in and anonymous partitions (`LAYOUTEVT#...`).
 */
export function ingestLayoutEventsDumpItem(
    state: LayoutEventsIngestState,
    item: Record<string, unknown>,
): void {
    const pk = item.pk;
    if (typeof pk !== 'string' || !pk.startsWith(LAYOUT_EVT_PK_PREFIX)) {
        return;
    }
    if (typeof item.sk !== 'string' || item.sk.length === 0) {
        return;
    }
    const row: LayoutEventDumpRow = {};
    for (const key of LAYOUT_EVENT_ITEM_KEYS) {
        if (key in item) {
            (row as Record<string, unknown>)[key] = item[key];
        }
    }
    state.events.push(row);
}

export function buildLayoutEventsIngestArtifact(
    state: LayoutEventsIngestState,
    params: { exportUid: string; exportAsOf: string; generatedAt?: string },
): LayoutEventsIngestArtifact {
    return {
        generatedAt: params.generatedAt ?? new Date().toISOString(),
        exportUid: params.exportUid,
        exportAsOf: params.exportAsOf,
        eventCount: state.events.length,
        events: state.events,
    };
}

export async function writeLayoutEventsIngestArtifact(
    s3: S3Client,
    bucket: string,
    artifact: LayoutEventsIngestArtifact,
): Promise<number> {
    const body = JSON.stringify(artifact);
    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: LAYOUT_EVENTS_INGEST_KEY,
        Body: body,
        ContentType: 'application/json',
    }));
    return Buffer.byteLength(body, 'utf8');
}