import { describe, expect, it } from 'vitest';
import {
    dumpDataFilesForUid,
    exportUidFromArn,
    exportUidFromManifestKey,
    preferNewerDumpExport,
    resolveDumpExportFromListing,
} from './dumpExport.js';

describe('dumpExport', () => {
    it('resolveDumpExportFromListing picks newest manifest and data shards', () => {
        const contents = [
            {
                Key: 'AWSDynamoDB/older-id/manifest-summary.json',
                LastModified: new Date('2026-01-01T00:00:00.000Z'),
            },
            {
                Key: 'AWSDynamoDB/newer-id/manifest-summary.json',
                LastModified: new Date('2026-02-01T00:00:00.000Z'),
            },
            { Key: 'AWSDynamoDB/newer-id/data/part-1.ion.gz' },
            { Key: 'AWSDynamoDB/newer-id/data/part-2.ion.gz' },
            { Key: 'AWSDynamoDB/older-id/data/stale.ion.gz' },
        ];
        const resolved = resolveDumpExportFromListing(contents);
        expect(resolved.uid).toBe('newer-id');
        expect(resolved.manifestKey).toBe('AWSDynamoDB/newer-id/manifest-summary.json');
        expect(resolved.dataFiles.map(f => f.Key)).toEqual([
            'AWSDynamoDB/newer-id/data/part-1.ion.gz',
            'AWSDynamoDB/newer-id/data/part-2.ion.gz',
        ]);
        expect(resolved.asOfIso).toBe('2026-02-01T00:00:00.000Z');
    });

    it('exportUidFromManifestKey parses uid from manifest key', () => {
        expect(exportUidFromManifestKey('AWSDynamoDB/01797292819916-da1701e6/manifest-summary.json'))
            .toBe('01797292819916-da1701e6');
        expect(exportUidFromManifestKey('AWSDynamoDB/foo/manifest-files.json')).toBeNull();
    });

    it('exportUidFromArn parses uid from ExportArn', () => {
        expect(exportUidFromArn(
            'arn:aws:dynamodb:us-east-1:153672715141:table/abstract-play-prod/export/01797292819916-da1701e6',
        )).toBe('01797292819916-da1701e6');
    });

    it('preferNewerDumpExport uses listing when manifest is newer than pointer', () => {
        const listing = {
            uid: 'new-export',
            manifestKey: 'AWSDynamoDB/new-export/manifest-summary.json',
            asOfMs: Date.parse('2026-12-15T00:03:23.000Z'),
            asOfIso: '2026-12-15T00:03:23.000Z',
            dataFiles: [{ Key: 'AWSDynamoDB/new-export/data/a.ion.gz' }],
        };
        const pointer = {
            uid: 'old-export',
            manifestKey: 'AWSDynamoDB/old-export/manifest-summary.json',
            dataFileKeys: ['AWSDynamoDB/old-export/data/a.ion.gz'],
            asOf: '2026-12-14T00:03:24.000Z',
        };
        const chosen = preferNewerDumpExport(pointer, listing);
        expect(chosen.uid).toBe('new-export');
    });

    it('dumpDataFilesForUid returns only ion.gz under data/', () => {
        const contents = [
            { Key: 'AWSDynamoDB/u1/data/a.ion.gz' },
            { Key: 'AWSDynamoDB/u1/data/b.txt' },
            { Key: 'AWSDynamoDB/u2/data/c.ion.gz' },
        ];
        expect(dumpDataFilesForUid(contents, 'u1').map(f => f.Key)).toEqual([
            'AWSDynamoDB/u1/data/a.ion.gz',
        ]);
    });
});