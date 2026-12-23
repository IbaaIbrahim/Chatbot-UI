import { describe, expect, it } from 'vitest';
import { columnStyle } from './tableColumns';

describe('columnStyle', () => {
    it('keeps a column of short texts on one line, as wide as they are', () => {
        expect(columnStyle(0)).toBe('--cb-column-wrap: nowrap');
        expect(columnStyle('18 ديسمبر 2026'.length)).toBe('--cb-column-wrap: nowrap');
        expect(columnStyle(17)).toBe('--cb-column-wrap: nowrap');
    });

    it('gives a column of sentences a readable line, wider for longer ones up to a limit', () => {
        expect(columnStyle(18)).toBe('--cb-column-min: 18ch');
        expect(columnStyle(100)).toBe('--cb-column-min: 18ch');
        expect(columnStyle(120)).toBe('--cb-column-min: 20ch');
        expect(columnStyle(2000)).toBe('--cb-column-min: 22ch');
    });
});
