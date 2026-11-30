import { makeBadgeArtwork } from './art.js?v=2';

const heroBadge = document.querySelector('[data-hero-lanyard]');

if (heroBadge) {
    const portrait = heroBadge.querySelector('img');
    const stage = heroBadge.querySelector('.hero-lanyard-stage');
    const flipButton = heroBadge.querySelector('.hero-lanyard-flip');
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const root = document.documentElement;
    let entryDone = !root.classList.contains('entry-js');
    let visible = false;
    let starting = false;
    let lanyard;

    function showStaticBadge() {
        heroBadge.removeAttribute('data-animated');
        flipButton.hidden = true;
        flipButton.setAttribute('aria-pressed', 'false');
        lanyard?.dispose();
        lanyard = undefined;
    }

    async function startBadge() {
        if (!entryDone || !visible || motion.matches || starting || lanyard) return;
        starting = true;
        try {
            const [{ mountHeroLanyard }] = await Promise.all([
                import('./scene.js?v=2'),
                portrait.decode()
            ]);
            await new Promise(resolve => {
                if (window.requestIdleCallback) requestIdleCallback(resolve, { timeout: 450 });
                else setTimeout(resolve, 0);
            });
            if (!visible || motion.matches) return;

            lanyard = mountHeroLanyard(stage, makeBadgeArtwork(portrait), {
                onReady() {
                    heroBadge.setAttribute('data-animated', '');
                    flipButton.hidden = false;
                },
                onFlip(backVisible) {
                    flipButton.setAttribute('aria-pressed', String(backVisible));
                },
                onContextLost: showStaticBadge
            });
        } catch {
            showStaticBadge();
        } finally {
            starting = false;
        }
    }

    flipButton.addEventListener('click', () => lanyard?.flip());
    motion.addEventListener('change', () => {
        if (motion.matches) showStaticBadge();
        else startBadge();
    });

    window.addEventListener('entry:done', () => {
        entryDone = true;
        startBadge();
    }, { once: true });

    new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible) startBadge();
    }, { threshold: 0.35 }).observe(heroBadge);
}
