type TTabsTitle = {
    [key: string]: string | number;
};

type TDashboardTabIndex = {
    [key: string]: number;
};

export const tabs_title: TTabsTitle = Object.freeze({
    WORKSPACE: 'Workspace',
    CHART: 'Chart',
});

export const DBOT_TABS: TDashboardTabIndex = Object.freeze({
    DASHBOARD: 0,
    BOT_BUILDER: 1,
    CHART: 2,
    TUTORIAL: 14,
});

export const MAX_STRATEGIES = 12;

export const TAB_IDS = [
    'id-dbot-dashboard',
    'id-bot-builder',
    'id-charts',
    'id-tradingview',
    'id-manual-trader',
    'id-trading-bots',
    'id-bulk-trader',
    'id-market-ai-intelligence',
    'id-analysis-tool',
    'id-risk-calculator',
    'id-market-mover',
    'id-copy-trading',
    'id-portfolio',
    'id-history',
    'id-tutorials',
    'id-watchlist',
    'id-signal-generator',
];

export const DEBOUNCE_INTERVAL_TIME = 500;