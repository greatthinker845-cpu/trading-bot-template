/** Decimal places a price needs for a pip size. 0.01 gives 2, 0.001 gives 3. */
export const decimalsForPip = (pip_size: number): number => {
    if (!(pip_size > 0)) return 2;
    return Math.max(0, Math.round(-Math.log10(pip_size)));
};

export const formatPrice = (quote: number, pip_size: number): string =>
    quote.toFixed(decimalsForPip(pip_size));

/** Converts Deriv epoch seconds to a local HH:MM:SS string. */
export const formatEpochTime = (epoch: number): string =>
    new Date(epoch * 1000).toLocaleTimeString([], { hour12: false });