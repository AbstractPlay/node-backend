'use strict';

/** Nightly 03:00 UTC pass — must finish within Lambda 900s before timing pass. */
export const RECORDS_CORE_BUILDERS = [
    'records',
    'ladder',
    'cooccur',
    'tournament',
    'recEvents',
    'layoutEvents',
    'thumbnails',
    'opsCandidates',
] as const;

/** Nightly 03:50 UTC pass — TTM shards + `mvtimes.json`. */
export const RECORDS_TIMING_BUILDERS = [
    'ttm',
    'moveTimes',
] as const;

export const DUMP_INGEST_BUILDER_IDS = [
    ...RECORDS_CORE_BUILDERS,
    ...RECORDS_TIMING_BUILDERS,
] as const;

export type DumpIngestBuilderId = typeof DUMP_INGEST_BUILDER_IDS[number];

export type DumpIngestEvent = {
    builders?: DumpIngestBuilderId[];
    exportUid?: string;
};

export type ResolvedIngestPlan = {
    builders: Set<DumpIngestBuilderId>;
    exportUid?: string;
};

const ALIAS_MAP: Record<string, DumpIngestBuilderId> = {
    moveTimes: 'moveTimes',
    movetimes: 'moveTimes',
    'move-times': 'moveTimes',
};

export function resolveIngestPlan(event: unknown): ResolvedIngestPlan {
    const raw = (event ?? {}) as DumpIngestEvent;
    let builders: DumpIngestBuilderId[];

    if (raw.builders === undefined || raw.builders.length === 0) {
        builders = [...DUMP_INGEST_BUILDER_IDS];
    } else {
        builders = raw.builders.map(id => {
            const normalized = ALIAS_MAP[id] ?? id;
            if (!(DUMP_INGEST_BUILDER_IDS as readonly string[]).includes(normalized)) {
                throw new Error(`Unknown dump ingest builder "${id}"`);
            }
            return normalized as DumpIngestBuilderId;
        });
    }

    return {
        builders: new Set(builders),
        exportUid: typeof raw.exportUid === 'string' && raw.exportUid.length > 0
            ? raw.exportUid
            : undefined,
    };
}

export function shouldRunIngestBuilder(plan: ResolvedIngestPlan, id: DumpIngestBuilderId): boolean {
    return plan.builders.has(id);
}

export function planIncludesAllBuilders(
    plan: ResolvedIngestPlan,
    ids: readonly DumpIngestBuilderId[],
): boolean {
    return ids.every(id => plan.builders.has(id));
}