'use strict';

import { S3Client } from "@aws-sdk/client-s3";
import { Handler } from "aws-lambda";
import { runStandaloneTournamentIngest } from "../ingest/runStandaloneIngest.js";

const REGION = "us-east-1";
const s3 = new S3Client({ region: REGION });

/** Manual recovery only — scheduled ingest runs inside `records` @ 03:00 UTC. */
export const handler: Handler = async (_event, _context) => {
    await runStandaloneTournamentIngest(s3);
    console.log("ALL DONE");
};