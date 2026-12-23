import { describe, expect, it } from 'vitest';
import { writtenDirection } from './direction';

describe('writtenDirection', () => {
    it('is the direction of the first letter', () => {
        expect(writtenDirection('123 make a check')).toBe('ltr');
        expect(writtenDirection('«أنشئ» a check')).toBe('rtl');
        expect(writtenDirection('בדיקה')).toBe('rtl');
    });

    it('reads past a skill\'s name, and not past a path', () => {
        expect(writtenDirection('/build-checklist للرافعات')).toBe('rtl');
        expect(writtenDirection('/build-checklist for forklifts')).toBe('ltr');
        expect(writtenDirection('/etc/hosts')).toBe('ltr');
    });

    it('is the chat\'s own where no letter says', () => {
        expect(writtenDirection('')).toBeUndefined();
        expect(writtenDirection('/')).toBeUndefined();
        expect(writtenDirection('/build-checklist ')).toBeUndefined();
        expect(writtenDirection('42?')).toBeUndefined();
    });
});
