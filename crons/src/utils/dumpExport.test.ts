import { describe, expect, it } from 'vitest';
import {
    dumpDataFilesForUid,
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