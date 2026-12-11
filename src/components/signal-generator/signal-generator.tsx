import React from 'react';
import { MarketSelector, useMarketSymbols, useSelectedCode } from '@/components/watchlist/watchlist';
import './signal-generator.scss';

const SECTIONS = [
    { id: 'scanner', label: 'Market Scanner' },
    { id: 'over-under', label: 'Over/Under Signals' },
    { id: 'matches-differs', label: 'Matches/Differs Signals' },
    { id: 'even-odd', label: 'Even/Odd Signals' },
    { id: 'rise-fall', label: 'Rise/Fall Signals' },
    { id: 'all', label: 'All Signals' },
    { id: 'settings', label: 'Signal Settings' },
] as const;

type TSectionId = (typeof SECTIONS)[number]['id'];

const SignalGenerator = () => {
    const [section, setSection] = React.useState<TSectionId>('scanner');
    const symbols = useMarketSymbols();
    const selected_code = useSelectedCode();
    const current = SECTIONS.find(item => item.id === section);

    return (
        <div className='signal-generator'>
            <nav className='signal-generator__nav' aria-label='Signal Generator sections'>
                {SECTIONS.map(item => (
                    <button
                        key={item.id}
                        type='button'
                        className={`signal-generator__nav-button${item.id === section ? ' is-active' : ''}`}
                        aria-pressed={item.id === section}
                        onClick={() => setSection(item.id)}
                    >
                        {item.label}
                    </button>
                ))}
            </nav>
            <section className='signal-generator__body'>
                <h2 className='signal-generator__title'>{current?.label}</h2>
                <MarketSelector symbols={symbols} selected_code={selected_code} />
                <div className='signal-generator__status'>
                    Waiting for data. No signals are shown until this section's engine is built.
                </div>
                <p className='signal-generator__note'>Past observations, not predictions.</p>
            </section>
        </div>
    );
};

export default SignalGenerator;