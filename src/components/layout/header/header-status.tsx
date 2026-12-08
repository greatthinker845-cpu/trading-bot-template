import clsx from 'clsx';
import { observer } from 'mobx-react-lite';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { localize } from '@deriv-com/translations';
import './header-status.scss';

const HeaderStatus = observer(() => {
    const { connectionStatus, activeLoginid } = useApiBase();

    // Deriv demo (virtual) login IDs start with "VR". Until login is built,
    // there is no login ID, so the app shows DEMO.
    const is_demo = !activeLoginid || activeLoginid.startsWith('VR');
    const is_connected = connectionStatus === CONNECTION_STATUS.OPENED;
    const connection_label = is_connected ? localize('Connected') : localize('Disconnected');

    return (
        <div className='header-status'>
            <span
                className={clsx('header-status__badge', {
                    'header-status__badge--demo': is_demo,
                    'header-status__badge--real': !is_demo,
                })}
            >
                {is_demo ? localize('DEMO') : localize('REAL')}
            </span>
            <span className='header-status__connection' title={connection_label}>
                <span
                    className={clsx('header-status__dot', {
                        'header-status__dot--on': is_connected,
                    })}
                />
                <span className='header-status__text'>{connection_label}</span>
            </span>
        </div>
    );
});

export default HeaderStatus;