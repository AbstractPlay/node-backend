/* eslint-env node */

/** Daily 03:00 UTC batch after unified dump ingest (core + timing `records` passes). */
export const BATCH_03_FUNCTIONS = ["records", "records-rec-analytics"];

/**
 * Legacy Lambda names from the old parallel dump batch — map to `records` invoke payload.
 * Shims remain invokable directly for one-off recovery.
 */
export const LEGACY_RECORDS_INVOKE_ALIASES = {
    "records-ttm": { builders: ["ttm"] },
    "records-move-times": { builders: ["moveTimes"] },
    "records-cooccur": { builders: ["cooccur"] },
    "tournament-data": { builders: ["tournament"] },
};

/** Keep in sync with `ingestPlan.ts` RECORDS_CORE_BUILDERS. */
export const RECORDS_CORE_BUILDERS = [
    "records",
    "ladder",
    "cooccur",
    "tournament",
    "recEvents",
    "layoutEvents",
    "thumbnails",
    "opsCandidates",
];

/** Keep in sync with `ingestPlan.ts` RECORDS_TIMING_BUILDERS. */
export const RECORDS_TIMING_BUILDERS = ["ttm", "moveTimes"];

export const DUMP_INGEST_BUILDER_IDS = [
    ...RECORDS_CORE_BUILDERS,
    ...RECORDS_TIMING_BUILDERS,
];

export const STEP_ORDER = [
    "batch",
    "manifest-early",
    "summarize",
    "fanout",
    "rating-notifications",
    "wait-workers",
    "manifest-late",
];

/** @returns {import('./run-records-pipeline-lib.mjs').RecordsInvocation[]} */
export function recordsPassInvocations(exportUid, onlyBuilders) {
    if (onlyBuilders !== undefined && onlyBuilders.length > 0) {
        return [{ functionName: "records", payload: buildRecordsInvokePayload(onlyBuilders, exportUid) }];
    }
    const corePayload = buildRecordsInvokePayload(RECORDS_CORE_BUILDERS, exportUid);
    const timingPayload = buildRecordsInvokePayload(RECORDS_TIMING_BUILDERS, exportUid);
    return [
        { functionName: "records", payload: corePayload },
        { functionName: "records", payload: timingPayload },
    ];
}

/**
 * @param {string[] | undefined} onlyBuilders
 * @param {string | undefined} exportUid
 * @returns {Record<string, unknown> | undefined}
 */
export function buildRecordsInvokePayload(onlyBuilders, exportUid) {
    /** @type {Record<string, unknown>} */
    const payload = {};
    if (onlyBuilders !== undefined && onlyBuilders.length > 0) {
        payload.builders = onlyBuilders;
    }
    if (exportUid !== undefined && exportUid.length > 0) {
        payload.exportUid = exportUid;
    }
    return Object.keys(payload).length > 0 ? payload : undefined;
}

/**
 * @param {{
 *   minimal: boolean;
 *   fromStep: string | null;
 *   onlyBuilders?: string[];
 *   exportUid?: string;
 * }} options
 */
export function stepsFromOptions(options) {
    if (options.minimal) {
        return [
            {
                id: "minimal",
                invocations: [
                    ...recordsPassInvocations(options.exportUid, options.onlyBuilders),
                    { functionName: "summarize" },
                ],
            },
        ];
    }

    const allSteps = allPipelineSteps(options);

    if (!options.fromStep) {
        return allSteps;
    }

    if (STEP_ORDER.includes(options.fromStep)) {
        return allSteps.slice(STEP_ORDER.indexOf(options.fromStep));
    }

    const legacyAlias = LEGACY_RECORDS_INVOKE_ALIASES[options.fromStep];
    if (legacyAlias !== undefined) {
        const legacyPayload = {
            ...legacyAlias,
            ...(options.exportUid ? { exportUid: options.exportUid } : {}),
        };
        return [
            {
                id: "batch",
                invocations: [
                    { functionName: "records", payload: legacyPayload },
                    { functionName: "records-rec-analytics" },
                ],
            },
            ...allSteps.slice(1),
        ];
    }

    const batchIdx = BATCH_03_FUNCTIONS.indexOf(options.fromStep);
    if (batchIdx >= 0) {
        const batchFns = BATCH_03_FUNCTIONS.slice(batchIdx);
        /** @type {import('./run-records-pipeline-lib.mjs').RecordsInvocation[]} */
        const invocations = [];
        if (batchFns.includes("records")) {
            invocations.push(...recordsPassInvocations(options.exportUid, options.onlyBuilders));
        }
        for (const fn of batchFns) {
            if (fn !== "records") {
                invocations.push({ functionName: fn });
            }
        }
        return [
            { id: "batch", invocations },
            ...allSteps.slice(1),
        ];
    }

    for (let i = 1; i < allSteps.length; i++) {
        const step = allSteps[i];
        if (step.wait) {
            continue;
        }
        const first = step.invocations[0]?.functionName;
        if (first === options.fromStep) {
            return allSteps.slice(i);
        }
    }

    throw new Error(`Could not resolve --from ${options.fromStep}`);
}

/**
 * @param {{ onlyBuilders?: string[]; exportUid?: string }} [options]
 */
export function allPipelineSteps(options = {}) {
    return [
        {
            id: "batch",
            invocations: [
                ...recordsPassInvocations(options.exportUid, options.onlyBuilders),
                { functionName: "records-rec-analytics" },
            ],
        },
        {
            id: "manifest-early",
            invocations: [{ functionName: "records-manifest" }],
        },
        {
            id: "summarize",
            invocations: [{ functionName: "summarize" }],
        },
        {
            id: "fanout",
            invocations: [{ functionName: "player-summary-fanout" }],
        },
        {
            id: "rating-notifications",
            invocations: [{ functionName: "rating-change-notifications" }],
        },
        { id: "wait-workers", wait: true },
        {
            id: "manifest-late",
            invocations: [{ functionName: "records-manifest" }],
        },
    ];
}

/**
 * @param {ReturnType<typeof stepsFromOptions>} steps
 * @param {{ minimal: boolean; fromStep: string | null }} options
 */
export function describePlan(steps, options) {
    if (options.minimal) {
        const inv = steps[0]?.invocations ?? [];
        return `minimal: ${inv.map((i) => i.functionName).join(" → ")}`;
    }
    const parts = [];
    for (const step of steps) {
        if (step.wait) {
            parts.push("wait player-summary workers");
            continue;
        }
        const labels = step.invocations.map((inv) => {
            if (inv.payload !== undefined && inv.functionName === "records") {
                return `records(${JSON.stringify(inv.payload)})`;
            }
            return inv.functionName;
        });
        parts.push(labels.join(" → "));
    }
    const suffix = options.fromStep ? ` (from ${options.fromStep})` : "";
    return parts.join(" → ") + suffix;
}

export function isValidFromStep(value) {
    return STEP_ORDER.includes(value) || PIPELINE_FUNCTION_NAMES.includes(value);
}

/** Lambdas that --from accepts by function name (in pipeline order). */
export const PIPELINE_FUNCTION_NAMES = [
    ...BATCH_03_FUNCTIONS,
    ...Object.keys(LEGACY_RECORDS_INVOKE_ALIASES),
    "records-manifest",
    "summarize",
    "player-summary-fanout",
    "rating-change-notifications",
];

export const MINIMAL_FUNCTIONS = ["records", "summarize"];

export function formatListStepsHelp() {
    const lines = [
        "Pipeline steps:",
        `  ${STEP_ORDER.join(" | ")}`,
        "",
        "03:00 batch Lambdas:",
        `  records (core builders) → records (timing builders) → ${BATCH_03_FUNCTIONS[1]}`,
        "",
        "Core builders (03:00 UTC):",
        `  ${RECORDS_CORE_BUILDERS.join(", ")}`,
        "",
        "Timing builders (03:50 UTC):",
        `  ${RECORDS_TIMING_BUILDERS.join(", ")}`,
        "",
        "Legacy batch resume aliases (invoke unified records with builders):",
        ...Object.entries(LEGACY_RECORDS_INVOKE_ALIASES).map(
            ([name, payload]) => `  ${name} → records ${JSON.stringify(payload)}`,
        ),
        "",
        "All dump ingest builder ids:",
        `  ${DUMP_INGEST_BUILDER_IDS.join(", ")}`,
    ];
    return lines.join("\n");
}