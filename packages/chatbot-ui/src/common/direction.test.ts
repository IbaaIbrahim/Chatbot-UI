import { describe, expect, it } from 'vitest';
import { estimateDirection } from './direction';

/**
 * Google's estimate (2026-12-23): more than 40% of right-to-left words make a
 * text right-to-left, whatever its first letter is.
 */
describe('estimateDirection', () => {
    it('is right-to-left for an Arabic sentence that opens with an English name', () => {
        expect(estimateDirection('React هي مكتبة لبناء الواجهات.')).toBe('rtl');
        expect(estimateDirection('Flowdit Dashboard يعرض النتائج الأخيرة لكل مصنع')).toBe('rtl');
        expect(estimateDirection('iPhone: מכשיר חדש')).toBe('rtl');
    });

    it('is left-to-right for an English sentence that opens with an Arabic word', () => {
        expect(estimateDirection('السلامة is the Arabic word for safety')).toBe('ltr');
    });

    it('turns above 40% of the words, not at it', () => {
        expect(estimateDirection('one two three واحد اثنان')).toBe('ltr');
        expect(estimateDirection('one two واحد اثنان')).toBe('rtl');
    });

    it('counts a word by its own first letter, past its punctuation and Markdown', () => {
        expect(estimateDirection('«الـAPI» **جديدة**')).toBe('rtl');
        expect(estimateDirection('"Check," **now**')).toBe('ltr');
    });

    it('does not count code, URLs or a skill\'s name', () => {
        expect(estimateDirection('شغّل `npm run build -- --watch` الآن')).toBe('rtl');
        expect(estimateDirection('المثال:\n```js\nconst answer = await call(one, two, three)\n```')).toBe('rtl');
        // Still arriving: the fence has not closed yet.
        expect(estimateDirection('المثال:\n```js\nconst answer = await call(')).toBe('rtl');
        expect(estimateDirection('راجع https://flowdit.com/a www.flowdit.com http://b.co')).toBe('rtl');
        expect(estimateDirection('/build-checklist /flowdit:flowdit-issues للرافعات')).toBe('rtl');
        // A path is a word like another.
        expect(estimateDirection('/etc/hosts')).toBe('ltr');
    });

    it('is left-to-right for a URL alone, and leaves the rest to the chat', () => {
        expect(estimateDirection('https://flowdit.com')).toBe('ltr');
        ['', '  ', '/', '/build-checklist ', '42?', '—', null, undefined].forEach(text => {
            expect(estimateDirection(text), String(text)).toBeUndefined();
        });
    });
});
