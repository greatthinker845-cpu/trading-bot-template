import React from 'react';
import { localize } from '@deriv-com/translations';

const MobileDisclaimer = () => (
    <div
        style={{
            width: '100%',
            flex: '0 0 100%',
            boxSizing: 'border-box',
            fontSize: '1rem',
            opacity: 0.8,
            padding: '0.5rem 1rem',
            textAlign: 'center',
        }}
    >
        {localize('Valpro is an independent third-party app. Trading carries a high risk of loss.')}
    </div>
);

export default MobileDisclaimer;