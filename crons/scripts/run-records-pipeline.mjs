/* eslint-env node */
/**
 * Invoke the records / stats Lambdas on AWS in production schedule order (minus dumpdb).
 *
 * Default: full stats pipeline — 03:00 batch (sequential), early manifest, summarize,
 * player-summary fan-out, rating-change notifications, wait for SQS workers, late manifest.
 *
 * Usage:
 *   node scripts/run-records-pipeline.mjs [--stage dev|prod] [--log]  # --log live-tails CloudWatch
 *   node scripts/run-records-pipeline.mjs --minimal   # legacy: records → summarize only
 *   node scripts/run-records-pipeline.mjs --from summarize
 *   node scripts/run-records-pipeline.mjs --from records-ttm   # resume mid-batch after records
 *   npm run run-records-pipeline -- --stage prod --log
 *
 * Requires AWS CLI v2 and credentials for the stage profile (AbstractPlayDev / AbstractPlayProd).
 * Invokes via `aws lambda invoke` with a 15-minute read timeout (not `serverless invoke`, whose
 * default ~2-minute SDK timeout retries and stacks duplicate Lambda executions).
 * records can run up to 15 minutes; summarize is shorter. Full pipeline may take hours.
 */
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { SQSClient, GetQueueAttributesCommand, ListQueuesCommand } from "@aws-sdk/client-sqs";
import {
    describePlan,
    formatListStepsHelp,
    isValidFromStep,
    stepsFromOptions,
} from "./run-records-pipeline-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REGION = "us-east-1";
const SERVICE = "abstract-play-backend-crons";

const STAGE_PROFILES = {
    dev: "AbstractPlayDev",
    prod: "AbstractPlayProd",
};

function usage() {
    console.log(`Usage: node scripts/run-records-pipeline.mjs [options]

  --stage <dev|prod>   Serverless stage (default: dev)
  --log                Live tail CloudWatch logs during each invoke (aws logs tail)
  --minimal            Legacy: records → summarize only
  --from <step|fn>     Start at pipeline step or Lambda name (legacy dump Lambdas
                       map to unified records + builders payload)
  --only <builders>    Comma-separated dump ingest builders for records invoke
  --export-uid <uid>   Pin DynamoDB export uid on records invoke
  --list-steps         Print pipeline steps, batch functions, and builder ids
  --dry-run            Print invoke plan without calling AWS
  --skip-wait          Do not poll SQS after player-summary-fanout
  --wait-timeout <min> Max minutes to wait for player-summary queue (default: 120)
  --help               Show this help`);
}

function parseArgs(argv) {
    let stage = "dev";
    let log = false;
    let minimal = false;
    let fromStep = null;
    let skipWait = false;
    let waitTimeoutMin = 120;
    let onlyBuilders = undefined;
    let exportUid = undefined;
    let listSteps = false;
    let dryRun = false;

    for (let i = 2; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--help" || arg === "-h") {
            usage();
            process.exit(0);
        } else if (arg === "--stage" && argv[i + 1]) {
            stage = argv[++i];
        } else if (arg === "--log") {
            log = true;
        } else if (arg === "--minimal") {
            minimal = true;
        } else if (arg === "--from" && argv[i + 1]) {
            fromStep = argv[++i];
        } else if (arg === "--only" && argv[i + 1]) {
            onlyBuilders = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
        } else if (arg === "--export-uid" && argv[i + 1]) {
            exportUid = argv[++i];
        } else if (arg === "--list-steps") {
            listSteps = true;
        } else if (arg === "--dry-run") {
            dryRun = true;
        } else if (arg === "--skip-wait") {
            skipWait = true;
        } else if (arg === "--wait-timeout" && argv[i + 1]) {
            waitTimeoutMin = Number(argv[++i]);
        } else {
            console.error(`Unknown argument: ${arg}`);
            usage();
            process.exit(1);
        }
    }

    if (listSteps) {
        console.log(formatListStepsHelp());
        process.exit(0);
    }

    if (minimal && fromStep) {
        console.error("--minimal and --from cannot be used together");
        process.exit(1);
    }
    if (fromStep && !isValidFromStep(fromStep)) {
        console.error(`Unknown --from: ${fromStep}`);
        usage();
        process.exit(1);
    }
    if (!STAGE_PROFILES[stage]) {
        console.error(`Unknown stage: ${stage} (expected dev or prod)`);
        process.exit(1);
    }

    return { stage, log, minimal, fromStep, skipWait, waitTimeoutMin, onlyBuilders, exportUid, dryRun };
}

const TAIL_START_DELAY_MS = 1500;
const TAIL_SILENCE_WARN_MS = 30_000;
/** Longest Lambda timeout in this pipeline (serverless.yml); CLI must wait at least this long. */
const LAMBDA_INVOKE_READ_TIMEOUT_SEC = 900;
const LOG_TAIL_SINCE = "1m";

function awsEnv(stage) {
    return {
        ...process.env,
        AWS_PROFILE: STAGE_PROFILES[stage],
        AWS_REGION: REGION,
    };
}

function lambdaFunctionName(stage, functionName) {
    return `${SERVICE}-${stage}-${functionName}`;
}

function lambdaLogGroup(stage, functionName) {
    return `/aws/lambda/${lambdaFunctionName(stage, functionName)}`;
}

function stopChildProcess(child) {
    if (child === null || child.pid === undefined) {
        return;
    }
    try {
        if (process.platform === "win32") {
            spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"], { shell: true });
        } else {
            child.kill("SIGTERM");
        }
    } catch {
        // Best-effort cleanup after invoke completes.
    }
}

function runAws(args, stage) {
    return new Promise((resolve, reject) => {
        let stdout = "";
        let stderr = "";
        const child = spawn("aws", args, {
            cwd: ROOT,
            shell: false,
            stdio: ["ignore", "pipe", "pipe"],
            env: awsEnv(stage),
        });
        child.stdout.on("data", (chunk) => {
            stdout += chunk;
        });
        child.stderr.on("data", (chunk) => {
            stderr += chunk;
        });
        child.on("error", reject);
        child.on("close", (code) => {
            if (code === 0) {
                resolve({ stdout, stderr });
                return;
            }
            const detail = stderr.trim() || stdout.trim();
            const err = new Error(
                `aws ${args.join(" ")} exited with code ${code}${detail ? `:\n${detail}` : ""}`,
            );
            err.status = code;
            reject(err);
        });
    });
}

async function invokeLambda(functionName, stage, payload) {
    const fnName = lambdaFunctionName(stage, functionName);
    const outFile = path.join(
        os.tmpdir(),
        `ap-pipeline-invoke-${functionName}-${Date.now()}.json`,
    );
    const payloadJson = JSON.stringify(payload ?? {});
    const payloadFile = path.join(
        os.tmpdir(),
        `ap-pipeline-payload-${functionName}-${Date.now()}.json`,
    );
    fs.writeFileSync(payloadFile, payloadJson, "utf8");
    const payloadUri = `file://${payloadFile.replace(/\\/g, "/")}`;
    const args = [
        "lambda",
        "invoke",
        "--function-name",
        fnName,
        "--cli-read-timeout",
        String(LAMBDA_INVOKE_READ_TIMEOUT_SEC),
        "--cli-connect-timeout",
        "60",
        "--cli-binary-format",
        "raw-in-base64-out",
        "--payload",
        payloadUri,
        "--region",
        REGION,
        "--output",
        "json",
        outFile,
    ];

  let invokeExitOk = false;
    try {
    const { stdout, stderr } = await runAws(args, stage);
    if (stderr.length > 0) {
        process.stderr.write(stderr);
    }
    invokeExitOk = true;

    let meta;
    try {
        meta = JSON.parse(stdout);
    } catch {
        throw new Error(`Lambda ${fnName}: could not parse invoke response: ${stdout}`);
    }

    let invokeResponseBody = "";
    try {
        invokeResponseBody = fs.readFileSync(outFile, "utf8");
    } finally {
        try {
            fs.unlinkSync(outFile);
        } catch {
            // Best-effort temp cleanup.
        }
    }

    if (meta.StatusCode !== 200 || meta.FunctionError) {
        throw new Error(
            `Lambda ${fnName} failed (StatusCode=${meta.StatusCode}, `
                + `FunctionError=${meta.FunctionError ?? "none"}): ${invokeResponseBody}`,
        );
    }
    } finally {
        try {
            fs.unlinkSync(payloadFile);
        } catch {
            // Best-effort temp cleanup.
        }
        if (!invokeExitOk) {
            // response cleanup handled below when invoke succeeds
        }
    }
}

function startLogTail(functionName, stage) {
    const logGroup = lambdaLogGroup(stage, functionName);
    const profile = STAGE_PROFILES[stage];
    console.log(`Tailing ${logGroup} (profile ${profile})...\n`);

    let bytesReceived = 0;
    const child = spawn(
        "aws",
        ["logs", "tail", logGroup, "--follow", "--format", "short", "--since", LOG_TAIL_SINCE],
        {
            cwd: ROOT,
            env: awsEnv(stage),
            shell: process.platform === "win32",
            stdio: ["ignore", "pipe", "pipe"],
        },
    );

    child.stdout.on("data", (chunk) => {
        bytesReceived += chunk.length;
        process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
        process.stderr.write(`[logs] ${chunk}`);
    });
    child.on("error", (err) => {
        console.error(`Log tail for ${functionName} failed to start: ${err.message}`);
        console.error("Install AWS CLI v2 and ensure the profile is configured.");
    });
    child.on("close", (code, signal) => {
        if (code !== 0 && code !== null) {
            console.error(
                `Log tail for ${functionName} exited (code=${code}, signal=${signal ?? "none"})`,
            );
        }
    });

    return { child, getBytesReceived: () => bytesReceived };
}

async function invoke(functionName, { stage, log, payload }) {
    const payloadLabel =
        payload !== undefined && Object.keys(payload).length > 0
            ? ` payload=${JSON.stringify(payload)}`
            : "";
    console.log(`\n>>> Invoking ${functionName} (stage: ${stage})${payloadLabel}...\n`);

    let tailHandle = null;
    let silenceTimer = null;
    if (log) {
        tailHandle = startLogTail(functionName, stage);
        silenceTimer = setTimeout(() => {
            if (tailHandle.getBytesReceived() === 0) {
                console.log(
                    "No log lines yet — lambda may be cold-starting; "
                        + "aws lambda invoke can also take a moment to start.\n",
                );
            }
        }, TAIL_SILENCE_WARN_MS);
        await sleep(TAIL_START_DELAY_MS);
    }

    try {
        const fnName = lambdaFunctionName(stage, functionName);
        console.log(
            `Calling aws lambda invoke ${fnName} `
                + `(read timeout ${LAMBDA_INVOKE_READ_TIMEOUT_SEC}s)...\n`,
        );
        await invokeLambda(functionName, stage, payload);
        console.log(`\n>>> ${functionName} finished.\n`);
    } finally {
        if (silenceTimer !== null) {
            clearTimeout(silenceTimer);
        }
        if (tailHandle !== null) {
            stopChildProcess(tailHandle.child);
            await sleep(250);
        }
    }
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function findPlayerSummaryQueueUrl(stage) {
    const profile = STAGE_PROFILES[stage];
    const sqs = new SQSClient({ region: REGION, profile });
    const prefix = `abstract-play-backend-crons-${stage}`;
    const { QueueUrls } = await sqs.send(new ListQueuesCommand({ QueueNamePrefix: prefix }));
    const urls = QueueUrls ?? [];
    const queueUrl = urls.find(
        (url) => url.includes("PlayerSummaryQueue") && !url.includes("DeadLetter"),
    );
    if (!queueUrl) {
        throw new Error(
            `Could not find PlayerSummaryQueue for stage ${stage} (prefix ${prefix})`,
        );
    }
    return { sqs, queueUrl };
}

async function waitForPlayerSummaryQueue(stage, { pollMs = 15_000, timeoutMs }) {
    const { sqs, queueUrl } = await findPlayerSummaryQueueUrl(stage);
    const start = Date.now();
    console.log(`\n>>> Waiting for player-summary SQS queue to drain (${queueUrl})...\n`);

    while (Date.now() - start < timeoutMs) {
        const { Attributes } = await sqs.send(
            new GetQueueAttributesCommand({
                QueueUrl: queueUrl,
                AttributeNames: [
                    "ApproximateNumberOfMessages",
                    "ApproximateNumberOfMessagesNotVisible",
                ],
            }),
        );
        const visible = Number(Attributes?.ApproximateNumberOfMessages ?? 0);
        const inflight = Number(Attributes?.ApproximateNumberOfMessagesNotVisible ?? 0);
        const total = visible + inflight;
        console.log(`Player summary queue: ${visible} visible, ${inflight} in-flight`);
        if (total === 0) {
            console.log("\n>>> Player summary queue drained.\n");
            return;
        }
        await sleep(pollMs);
    }

    throw new Error(`Timed out after ${timeoutMs / 60_000} minutes waiting for player summary queue`);
}

async function runStep(step, options) {
    if (step.wait) {
        if (options.skipWait) {
            console.log("\n>>> Skipping player-summary queue wait (--skip-wait).\n");
            return;
        }
        await waitForPlayerSummaryQueue(options.stage, {
            timeoutMs: options.waitTimeoutMin * 60_000,
        });
        return;
    }

    for (const inv of step.invocations) {
        if (options.dryRun) {
            console.log(`[dry-run] would invoke ${inv.functionName} payload=${JSON.stringify(inv.payload ?? {})}`);
            continue;
        }
        await invoke(inv.functionName, { ...options, payload: inv.payload });
    }
}

async function main() {
    const options = parseArgs(process.argv);
    const steps = stepsFromOptions(options);

    console.log(`Records pipeline: ${describePlan(steps, options)} (stage: ${options.stage})`);

    for (const step of steps) {
        try {
            await runStep(step, options);
        } catch (err) {
            const label = step.id ?? step.invocations?.map((i) => i.functionName).join(", ") ?? "step";
            console.error(`\nFailed during ${label}.`);
            if (err instanceof Error) {
                console.error(err.message);
            }
            process.exit(typeof err.status === "number" ? err.status : 1);
        }
    }

    console.log("Records pipeline completed successfully.");
}

main();