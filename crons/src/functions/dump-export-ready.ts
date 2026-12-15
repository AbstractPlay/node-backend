'use strict';

import { S3Client } from '@aws-sdk/client-s3';
import type { S3Handler } from 'aws-lambda';
import {
  DUMP_BUCKET,
  exportUidFromManifestKey,
  publishLatestDumpExportPointer,
} from '../utils/dumpExport.js';

const s3 = new S3Client({ region: 'us-east-1' });

export const handler: S3Handler = async event => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));

    if (bucket !== DUMP_BUCKET) {
      console.log(`Ignoring object in bucket ${bucket}`);
      continue;
    }

    const uid = exportUidFromManifestKey(key);
    if (uid === null) {
      console.log(`Ignoring non-manifest key ${key}`);
      continue;
    }

    console.log(`Export manifest ready: ${key} (uid ${uid})`);
    await publishLatestDumpExportPointer(s3, uid);
  }
};