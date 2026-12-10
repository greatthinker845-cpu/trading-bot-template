import { RateLimiter } from '../rate-limiter';

describe('RateLimiter', () => {
    it('sends immediately while under the limit', () => {
        let now = 0;
        const limiter = new RateLimiter(2, 60000, () => now);

        expect(limiter.reserve()).toBe(0);
        expect(limiter.reserve()).toBe(0);
    });

    it('delays the call that goes over the limit until a slot frees up', () => {
        let now = 0;
        const limiter = new RateLimiter(2, 60000, () => now);
        limiter.reserve();
        limiter.reserve();

        expect(limiter.reserve()).toBe(60000);
    });

    it('frees slots once the window has passed', () => {
        let now = 0;
        const limiter = new RateLimiter(2, 60000, () => now);
        limiter.reserve();
        limiter.reserve();

        now = 60000;
        expect(limiter.reserve()).toBe(0);
    });
});