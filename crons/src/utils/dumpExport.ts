'use strict';

/**
 * Shared helpers for reading the daily DynamoDB ION export in S3.
 * Keep in sync with node-backend abandoned-account cleanup plan when changing dump selection.
 */
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
  type _Object,
} from '@aws-sdk/client-s3';
import { gunzipSync, strFromU8 } from 'fflate';
import { load as loadIon } from 'ion-js';
import type { BasicRec } from '../types/index.js';
import {
  createAbandonedAccountDumpCollector,
  finalizeAbandonedAccountDumpCandidates,
  processAbandonedAccountDumpItem,
  type AbandonedAccountDumpResult,
} from '@backend/lib/abandonedAccountDumpCandidates.js';

export const DUMP_BUCKET = 'abstractplay-db-dump';
export const EXPORT_PREFIX = 'AWSDynamoDB/';
export const LATEST_DUMP_EXPORT_KEY = 'AWSDynamoDB/latest-export.json';

export type LatestDumpExportPointer = {
  uid: string;
  manifestKey: string;
  dataFileKeys: string[];
  asOf: string;
};

export type ResolvedDumpExport = {
  uid: string;
  manifestKey: string;
  asOfMs: number;
  asOfIso: string;
  dataFiles: _Object[];
};

export async function listDumpBucketObjects(s3: S3Client): Promise<_Object[]> {
  const command = new ListObjectsV2Command({ Bucket: DUMP_BUCKET });
  const allContents: _Object[] = [];
  let isTruncated = true;

  while (isTruncated) {
    const { Contents, IsTruncated, NextContinuationToken } = await s3.send(command);
    if (Contents === undefined) {
      throw new Error('Could not list dump bucket contents');
    }
    allContents.push(...Contents);
    isTruncated = IsTruncated ?? false;
    command.input.ContinuationToken = NextContinuationToken;
  }

  return allContents;
}

export function resolveDumpExportFromListing(allContents: _Object[]): ResolvedDumpExport {
  const manifests = allContents.filter(c => c.Key?.includes('manifest-summary.json'));
  manifests.sort((a, b) => b.LastModified!.toISOString().localeCompare(a.LastModified!.toISOString()));
  const latest = manifests[0];
  if (latest?.Key === undefined) {
    throw new Error('No manifest-summary.json found in dump bucket');
  }
  const match = latest.Key.match(/^AWSDynamoDB\/(\S+)\/manifest-summary.json$/);
  if (match === null) {
    throw new Error(`Could not extract uid from "${latest.Key}"`);
  }
  const uid = match[1]!;
  const dataFiles = dumpDataFilesForUid(allContents, uid);
  const asOfMs = latest.LastModified?.getTime() ?? Date.now();
  return {
    uid,
    manifestKey: latest.Key,
    asOfMs,
    asOfIso: latest.LastModified?.toISOString() ?? new Date(asOfMs).toISOString(),
    dataFiles,
  };
}

export function findLatestDumpUid(allContents: _Object[]): string {
  return resolveDumpExportFromListing(allContents).uid;
}

export function dumpDataFilesForUid(allContents: _Object[], uid: string): _Object[] {
  return allContents.filter(c => c.Key?.includes(`${uid}/data/`) && c.Key?.endsWith('.ion.gz'));
}

async function readLatestDumpExportPointer(s3: S3Client): Promise<LatestDumpExportPointer | null> {
  try {
    const response = await s3.send(new GetObjectCommand({
      Bucket: DUMP_BUCKET,
      Key: LATEST_DUMP_EXPORT_KEY,
    }));
    const body = await response.Body?.transformToString();
    if (body === undefined || body.length === 0) {
      return null;
    }
    const parsed = JSON.parse(body) as LatestDumpExportPointer;
    if (
      typeof parsed.uid !== 'string'
      || typeof parsed.manifestKey !== 'string'
      || !Array.isArray(parsed.dataFileKeys)
      || typeof parsed.asOf !== 'string'
    ) {
      return null;
    }
    return parsed;
  } catch (err) {
    const code = (err as { name?: string }).name;
    if (code === 'NoSuchKey' || code === 'NotFound') {
      return null;
    }
    throw err;
  }
}

export function exportUidFromArn(exportArn: string): string {
  const match = exportArn.match(/\/export\/([^/]+)$/);
  if (match === null) {
    throw new Error(`Could not parse export uid from ExportArn "${exportArn}"`);
  }
  return match[1]!;
}

/** `AWSDynamoDB/{uid}/manifest-summary.json` → uid, or null if the key is not an export manifest. */
export function exportUidFromManifestKey(key: string): string | null {
  const match = key.match(/^AWSDynamoDB\/([^/]+)\/manifest-summary\.json$/);
  return match?.[1] ?? null;
}

/** Refresh `latest-export.json` for a completed export uid (manifest + data/*.ion.gz keys). */
export async function publishLatestDumpExportPointer(
  s3: S3Client,
  uid: string,
): Promise<ResolvedDumpExport> {
  const allContents = await listDumpBucketObjects(s3);
  const exportRef = resolveDumpExportByUid(allContents, uid);
  await writeLatestDumpExportPointer(s3, exportRef);
  console.log(`Wrote ${LATEST_DUMP_EXPORT_KEY} for export ${exportRef.uid} (asOf ${exportRef.asOfIso})`);
  return exportRef;
}

export async function writeLatestDumpExportPointer(
  s3: S3Client,
  exportRef: ResolvedDumpExport,
): Promise<void> {
  const pointer: LatestDumpExportPointer = {
    uid: exportRef.uid,
    manifestKey: exportRef.manifestKey,
    dataFileKeys: exportRef.dataFiles
      .map(f => f.Key)
      .filter((key): key is string => typeof key === 'string'),
    asOf: exportRef.asOfIso,
  };
  await s3.send(new PutObjectCommand({
    Bucket: DUMP_BUCKET,
    Key: LATEST_DUMP_EXPORT_KEY,
    Body: JSON.stringify(pointer, null, 2),
    ContentType: 'application/json',
  }));
}

/**
 * Resolves the newest completed export. Prefers `AWSDynamoDB/latest-export.json`
 * when present; falls back to a full bucket listing by manifest LastModified.
 */
export function resolveDumpExportByUid(allContents: _Object[], uid: string): ResolvedDumpExport {
  const manifestKey = `AWSDynamoDB/${uid}/manifest-summary.json`;
  const manifest = allContents.find(c => c.Key === manifestKey);
  if (manifest?.Key === undefined) {
    throw new Error(`No manifest-summary.json for export uid "${uid}"`);
  }
  const dataFiles = dumpDataFilesForUid(allContents, uid);
  if (dataFiles.length === 0) {
    throw new Error(`No data/*.ion.gz files for export uid "${uid}"`);
  }
  const asOfMs = manifest.LastModified?.getTime() ?? Date.now();
  return {
    uid,
    manifestKey,
    asOfMs,
    asOfIso: manifest.LastModified?.toISOString() ?? new Date(asOfMs).toISOString(),
    dataFiles,
  };
}

export function preferNewerDumpExport(
  pointer: LatestDumpExportPointer,
  fromListing: ResolvedDumpExport,
): ResolvedDumpExport {
  const pointerAsOfMs = Date.parse(pointer.asOf);
  if (!Number.isFinite(pointerAsOfMs) || pointer.dataFileKeys.length === 0) {
    return fromListing;
  }
  const listingIsNewer = fromListing.asOfMs > pointerAsOfMs
    || (fromListing.asOfMs === pointerAsOfMs && fromListing.uid !== pointer.uid);
  if (listingIsNewer) {
    console.log(
      `Dump export: newer manifest ${fromListing.uid} (asOf ${fromListing.asOfIso}) `
        + `than pointer ${pointer.uid} (asOf ${pointer.asOf}); using listing`,
    );
    return fromListing;
  }
  return {
    uid: pointer.uid,
    manifestKey: pointer.manifestKey,
    asOfMs: pointerAsOfMs,
    asOfIso: pointer.asOf,
    dataFiles: pointer.dataFileKeys.map(Key => ({ Key })),
  };
}

export async function readLatestDumpExport(s3: S3Client): Promise<ResolvedDumpExport> {
  const allContents = await listDumpBucketObjects(s3);
  const fromListing = resolveDumpExportFromListing(allContents);
  const pointer = await readLatestDumpExportPointer(s3);
  if (pointer !== null) {
    return preferNewerDumpExport(pointer, fromListing);
  }
  return fromListing;
}

/** Latest export by pointer/listing, or a pinned uid (ops re-run). */
export async function readDumpExport(
  s3: S3Client,
  opts?: { exportUid?: string },
): Promise<ResolvedDumpExport> {
  if (opts?.exportUid !== undefined && opts.exportUid.length > 0) {
    const allContents = await listDumpBucketObjects(s3);
    return resolveDumpExportByUid(allContents, opts.exportUid);
  }
  return readLatestDumpExport(s3);
}

export async function streamDumpExportItems(
  s3: S3Client,
  dataFiles: _Object[],
  onItem: (item: Record<string, unknown>) => void,
): Promise<void> {
  for (const file of dataFiles) {
    console.log(`Loading ${file.Key ?? '(missing key)'}`);
    await forEachIonItem(s3, file, onItem);
  }
}

export async function forEachIonItem(
  s3: S3Client,
  file: _Object,
  onItem: (item: Record<string, unknown>) => void,
): Promise<void> {
  if (file.Key === undefined) {
    return;
  }
  const response = await s3.send(new GetObjectCommand({
    Bucket: DUMP_BUCKET,
    Key: file.Key,
  }));
  const bytes = await response.Body?.transformToByteArray();
  if (bytes === undefined) {
    throw new Error(`Could not load bytes from file ${file.Key}`);
  }

  const ion = gunzipSync(bytes);
  let sofar = '';
  let ptr = 0;
  const chunk = 1_000_000;
  while (ptr < ion.length) {
    sofar += strFromU8(ion.slice(ptr, ptr + chunk));
    while (sofar.includes('}}\n')) {
      const idx = sofar.indexOf('}}\n');
      const line = sofar.substring(0, idx + 2);
      sofar = sofar.substring(idx + 3);
      try {
        const outerRec = loadIon(line);
        if (outerRec === null) {
          continue;
        }
        const json = JSON.parse(JSON.stringify(outerRec)) as BasicRec;
        onItem(json.Item as Record<string, unknown>);
      } catch {
        // skip malformed lines
      }
    }
    ptr += chunk;
  }
}

export async function collectUserCandidatesFromDump(
  s3: S3Client,
  allContents: _Object[],
  uid: string,
  inactiveBeforeMs: number,
): Promise<string[]> {
  const candidates = new Set<string>();
  const dataFiles = dumpDataFilesForUid(allContents, uid);

  for (const file of dataFiles) {
    await forEachIonItem(s3, file, item => {
      if (item.pk !== 'USER' || typeof item.sk !== 'string') {
        return;
      }
      if (item.cleaned === true) {
        return;
      }
      const lastSeen = item.lastSeen;
      if (typeof lastSeen !== 'number' || lastSeen >= inactiveBeforeMs) {
        return;
      }
      candidates.add(item.sk);
    });
  }

  return [...candidates];
}

export async function collectAbandonedAccountDeletionCandidatesFromDump(
  s3: S3Client,
  allContents: _Object[],
  uid: string,
  inactiveBeforeMs: number,
  opts?: { trackOpenChallengeDefer?: boolean },
): Promise<AbandonedAccountDumpResult> {
  const state = createAbandonedAccountDumpCollector();
  const dataFiles = dumpDataFilesForUid(allContents, uid);

  for (const file of dataFiles) {
    await forEachIonItem(s3, file, item => {
      processAbandonedAccountDumpItem(state, item);
    });
  }

  return finalizeAbandonedAccountDumpCandidates(state, inactiveBeforeMs, opts);
}

export type { AbandonedAccountDumpResult, AbandonedAccountDumpCandidate } from '@backend/lib/abandonedAccountDumpCandidates.js';
