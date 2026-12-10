import { makeBadgeArtwork } from './art.js?v=4';

const heroBadge = document.querySelector('[data-hero-lanyard]');

if (heroBadge) {
    const portrait = heroBadge.querySelector('img');
    const stage = heroBadge.querySelector('.hero-lanyard-stage');
    const flipButton = heroBadge.querySelector('.hero-lanyard-flip');
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const compact = window.matchMedia('(max-width: 900px), (pointer: coarse)');
    const root = document.documentElement;
    let entryDone = !root.classList.contains('entry-js');
    let visible = false;
    let starting = false;
    let failed = false;
    let generation = 0;
    let lanyard;

    // Native scrolling and the static badge are the lightest option on phones.
    const canAnimate = () => !motion.matches && !compact.matches && !navigator.connection?.saveData;

    function showStaticBadge() {
        generation++;
        heroBadge.removeAttribute('data-animated');
        heroBadge.removeAttribute('data-initializing');
        flipButton.hidden = true;
        flipButton.setAttribute('aria-pressed', 'false');
        lanyard?.dispose();
        lanyard = undefined;
    }

    async function startBadge() {
        if (!entryDone || !visible || !canAnimate() || document.hidden || starting || lanyard || failed) return;
        starting = true;
        const attempt = generation;
        try {
            const [{ mountHeroLanyard }] = await Promise.all([
                import('./scene.js?v=4'),
                portrait.decode()
            ]);
            await new Promise(resolve => {
                if (window.requestIdleCallback) requestIdleCallback(resolve, { timeout: 450 });
                else setTimeout(resolve, 0);
            });
            if (attempt !== generation || !visible || !canAnimate() || document.hidden) return;

            heroBadge.setAttribute('data-initializing', '');
            lanyard = mountHeroLanyard(stage, makeBadgeArtwork(portrait), {
                onReady() {
                    if (attempt !== generation || !canAnimate()) return;
                    heroBadge.setAttribute('data-animated', '');
                    heroBadge.removeAttribute('data-initializing');
                    flipButton.hidden = false;
                },
                onFlip(backVisible) {
                    flipButton.setAttribute('aria-pressed', String(backVisible));
                },
                onContextLost() {
                    failed = true;
                    showStaticBadge();
                }
            });
        } catch {
            failed = true;
            showStaticBadge();
        } finally {
            starting = false;
            // A viewport/motion change can invalidate an import in flight.
            if (attempt !== generation && !failed) startBadge();
        }
    }

    flipButton.addEventListener('click', () => lanyard?.flip());
    [motion, compact].forEach(query => query.addEventListener('change', () => {
        if (!canAnimate()) showStaticBadge();
        else startBadge();
    }));

    window.addEventListener('entry:done', () => {
        entryDone = true;
        startBadge();
    }, { once: true });
    window.addEventListener('pagehide', showStaticBadge);
    window.addEventListener('pageshow', startBadge);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) startBadge();
    });

    new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible) startBadge();
    }, { threshold: 0.15 }).observe(heroBadge);
}
