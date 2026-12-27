import React from 'react';
import { WORKING_WORDS_INTERVAL_MS, nextPhraseIndex, splitWorkingWords } from '../../common/workingWords';
import { useLabels } from '../../store/hooks';
import { ThinkingIndicator } from '../ThinkingIndicator/ThinkingIndicator';

/**
 * The moving mark with a phrase that changes every few seconds: a turn is
 * running. See common/workingWords.ts for what it says. Since 5.2.
 */
export const WorkingIndicator: React.FC = () => {
    const { workingWords } = useLabels();
    const phrases = React.useMemo(() => splitWorkingWords(workingWords), [workingWords]);
    // The place in the list, not the phrase: another language then shows its own at once.
    const [index, setIndex] = React.useState(() => nextPhraseIndex(phrases.length, null));

    React.useEffect(() => {
        if (phrases.length < 2) return undefined;
        const timer = setInterval(
            () => setIndex(current => nextPhraseIndex(phrases.length, current)),
            WORKING_WORDS_INTERVAL_MS,
        );
        return () => clearInterval(timer);
    }, [phrases.length]);

    return <ThinkingIndicator text={phrases[index % phrases.length]} />;
};
