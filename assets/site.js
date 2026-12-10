/* Native navigation and stable, keyboard-accessible overlays. */
(function () {
    'use strict';
    var root = document.documentElement;
    var menu = document.getElementById('mmenu');
    var menuButton = document.getElementById('mbtn');
    var modal = document.getElementById('modal');
    var modalImage = modal.querySelector('img');
    var activeOverlay = null;
    var returnFocus = null;
    var inertElements = [];
    var previousOverflow = '';
    root.classList.add('site-ready');
    menuButton.hidden = false;

    function focusable(overlay) {
        return Array.from(overlay.querySelectorAll('a[href],button:not([disabled]),[tabindex="0"]'));
    }
    function closeOverlay(restoreFocus) {
        if (!activeOverlay) return;
        var overlay = activeOverlay;
        activeOverlay = null;
        overlay.hidden = true;
        overlay.inert = true;
        inertElements.forEach(function (element) { element.inert = false; });
        inertElements = [];
        document.body.style.overflow = previousOverflow;
        menuButton.setAttribute('aria-expanded', 'false');
        if (overlay === modal) modalImage.removeAttribute('src');
        if (restoreFocus !== false && returnFocus && returnFocus.isConnected) returnFocus.focus({preventScroll:true});
    }
    function openOverlay(overlay, trigger) {
        closeOverlay(false);
        returnFocus = trigger || document.activeElement;
        activeOverlay = overlay;
        previousOverflow = document.body.style.overflow;
        Array.from(document.body.children).forEach(function (element) {
            if (element !== overlay && element.tagName !== 'SCRIPT' && !element.inert) {
                element.inert = true;
                inertElements.push(element);
            }
        });
        overlay.hidden = false;
        overlay.inert = false;
        document.body.style.overflow = 'hidden';
        menuButton.setAttribute('aria-expanded', String(overlay === menu));
        focusable(overlay)[0].focus({preventScroll:true});
    }
    menuButton.addEventListener('click', function () { openOverlay(menu, menuButton); });
    document.getElementById('mclose2').addEventListener('click', function () { closeOverlay(); });
    document.getElementById('mclose').addEventListener('click', function () { closeOverlay(); });
    menu.querySelectorAll('a').forEach(function (link) {
        link.addEventListener('click', function () {
            closeOverlay(false);
            var target = document.getElementById(link.hash.slice(1));
            if (target) {
                if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
                target.focus({preventScroll:true});
            }
        });
    });
    document.querySelectorAll('[data-modal]').forEach(function (button) {
        button.addEventListener('click', function (event) {
            event.preventDefault();
            openOverlay(modal, button);
            modalImage.src = button.dataset.modal;
            modalImage.alt = button.querySelector('img').alt;
        });
    });
    modal.addEventListener('click', function (event) { if (event.target === modal) closeOverlay(); });
    document.addEventListener('keydown', function (event) {
        if (!activeOverlay) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            closeOverlay();
        } else if (event.key === 'Tab') {
            var controls = focusable(activeOverlay);
            var first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault(); last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault(); first.focus();
            }
        }
    });
    var desktop = matchMedia('(min-width:900px)');
    desktop.addEventListener('change', function (event) { if (event.matches && activeOverlay === menu) closeOverlay(false); });
    window.addEventListener('pagehide', function () { closeOverlay(false); });

    /* Native anchors preserve URL hashes, history, and scroll-margin. */
    var progress = document.getElementById('progress');
    var topButton = document.getElementById('toTop');
    var queued = false;
    var scrollHeight = 0;
    function updateScroll() {
        var y = window.scrollY;
        progress.style.transform = 'scaleX(' + (scrollHeight > 0 ? Math.min(1, y / scrollHeight) : 0) + ')';
        topButton.classList.toggle('vis', y > 300);
        queued = false;
    }
    function measure() {
        scrollHeight = document.documentElement.scrollHeight - window.innerHeight;
        updateScroll();
    }
    window.addEventListener('scroll', function () {
        if (!queued) { queued = true; requestAnimationFrame(updateScroll); }
    }, {passive:true});
    window.addEventListener('resize', measure, {passive:true});
    window.addEventListener('load', measure, {once:true});
    if ('ResizeObserver' in window) new ResizeObserver(measure).observe(document.body);
    measure();
    topButton.addEventListener('click', function () {
        if (location.hash !== '#home') history.pushState(null, '', '#home');
        document.getElementById('home').focus({preventScroll:true});
        window.scrollTo({top:0, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
    });
    var navLinks = document.querySelectorAll('.nav-d a');
    if ('IntersectionObserver' in window) {
        var sectionObserver = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                navLinks.forEach(function (link) {
                    if (link.hash === '#' + entry.target.id) link.setAttribute('aria-current', 'location');
                    else link.removeAttribute('aria-current');
                });
            });
        }, {rootMargin:'-15% 0px -65% 0px'});
        navLinks.forEach(function (link) { var section = document.getElementById(link.hash.slice(1)); if (section) sectionObserver.observe(section); });
    }
    document.querySelectorAll('.bar i[data-w]').forEach(function (bar) { bar.style.width = bar.dataset.w; });

    /* Tabs follow the standard Arrow/Home/End keyboard pattern. */
    var tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    function selectTab(tab) {
        tabs.forEach(function (item) {
            var selected = item === tab;
            item.classList.toggle('on', selected);
            item.setAttribute('aria-selected', String(selected));
            item.tabIndex = selected ? 0 : -1;
            var panel = document.getElementById(item.getAttribute('aria-controls'));
            panel.hidden = !selected;
            panel.classList.toggle('on', selected);
        });
    }
    tabs.forEach(function (tab, index) {
        tab.addEventListener('click', function () { selectTab(tab); });
        tab.addEventListener('keydown', function (event) {
            var next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
            if (next < 0) return;
            event.preventDefault(); selectTab(tabs[next]); tabs[next].focus();
        });
    });
    var timeElement = document.getElementById('local-time');
    function updateTime() {
        if (!document.hidden) timeElement.textContent = new Intl.DateTimeFormat('en-IN', {hour:'2-digit',minute:'2-digit',hour12:true,timeZone:'Asia/Kolkata'}).format(new Date());
    }
    updateTime();
    setInterval(updateTime, 60000);
    document.addEventListener('visibilitychange', updateTime);

    /* Analytics remain deferred until after the page is interactive. */
    var clarityStarted = false;
    function loadClarity() {
        if (clarityStarted) return;
        clarityStarted = true;
        window.clarity = window.clarity || function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
        var script = document.createElement('script');
        script.src = 'https://www.clarity.ms/tag/uv3vr499de'; script.async = true;
        document.head.appendChild(script);
    }
    if ('requestIdleCallback' in window) requestIdleCallback(loadClarity, {timeout:5000});
    else setTimeout(loadClarity, 5000);
})();
