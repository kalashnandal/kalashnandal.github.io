"""Browser flows with simulated Google, location and orientation; no paid API calls."""
import functools
import http.server
import os
from pathlib import Path
import shutil
import threading
import unittest

from playwright.sync_api import sync_playwright, expect

APP = Path(__file__).resolve().parents[1]
MAPS_STUB = """
export async function loadGoogleMaps() { window.__mapLoads = (window.__mapLoads || 0) + 1; }
export async function searchStores(center, radius) {
  window.__searches = (window.__searches || 0) + 1;
  window.__radius = radius;
  if (window.__storeError) throw new Error('Nearby stores could not be loaded.');
  if (window.__deferSearch) return new Promise(resolve => { window.__resolveSearch = resolve; });
  return window.__emptySearch ? [] : [
    {id:'further',name:'Farther Store',address:'Second Avenue',lat:28.637,lng:77.22},
    {id:'nearest',name:'Near & Dear <b>Shop</b>',address:'First Avenue',lat:28.631,lng:77.218},
  ];
}
export function createStoreMap(container, {onSelect}) {
  return { render(origin, stores, selectedId) { container.textContent = 'Interactive map (test)'; }, destroy() { container.replaceChildren(); } };
}
"""
GEO_STUB = """
window.__watches = 0;
window.__clears = 0;
Object.defineProperty(navigator, 'geolocation', {value: {
 watchPosition(success, error) {
   window.__watches++;
   window.__fix = success; window.__geoError = error;
   setTimeout(() => window.__denyLocation ? error({code:1}) : success({coords:{latitude:28.6304,longitude:77.2177,accuracy:12}}), 10);
   return window.__watches;
 },
 clearWatch() {window.__clears++;}
}});
window.DeviceOrientationEvent = class DeviceOrientationEvent extends Event {};
window.DeviceOrientationEvent.requestPermission = () => Promise.resolve(window.__denyCompass ? 'denied' : 'granted');
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class BrowserChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(APP.parent)))
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.url = f'http://127.0.0.1:{cls.server.server_port}/bottle-compass/'
        cls.playwright = sync_playwright().start()
        executable = shutil.which('chromium')
        cls.browser = cls.playwright.chromium.launch(headless=True, executable_path=executable, args=['--no-sandbox'])

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        self.context = self.browser.new_context(viewport={'width':1440, 'height':1100}, reduced_motion='reduce')
        self.page = self.context.new_page()
        self.errors = []
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
        self.page.route('**/maps.mjs', lambda route: route.fulfill(status=200, content_type='text/javascript', body=MAPS_STUB))
        self.page.route('https://fonts.googleapis.com/**', lambda route: route.abort())
        self.page.route('https://fonts.gstatic.com/**', lambda route: route.abort())
        self.page.add_init_script(GEO_STUB)
        self.page.goto(self.url)

    def tearDown(self):
        errors = self.errors[:]
        self.context.close()
        self.assertEqual(errors, [], 'Unexpected browser exception')

    def live(self):
        self.page.locator('#locateBtn').click()
        expect(self.page.locator('.store-card')).to_have_count(2)

    def test_demo_selection_help_and_responsive_layout(self):
        page = self.page
        page.locator('#demoBtn').click()
        expect(page.locator('#modeBadge')).to_contain_text('FICTIONAL')
        expect(page.locator('.store-card')).to_have_count(3)
        expect(page.locator('#selectedName')).to_have_text('Oak & Barrel')
        expect(page.locator('#directionsLink')).to_have_attribute('aria-disabled', 'true')
        page.locator('.store-card').nth(1).click()
        expect(page.locator('#selectedName')).to_have_text('The Bottle Shop')
        expect(page.locator('.demo-pin.is-selected')).to_have_count(1)
        self.assertIsNone(page.evaluate('window.__mapLoads'))
        self.assertEqual(page.evaluate('window.__watches'), 0)
        page.locator('#helpBtn').click()
        expect(page.locator('#helpDialog')).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.locator('#helpDialog')).not_to_be_visible()
        for width in [1440, 768, 390, 320]:
            page.set_viewport_size({'width':width, 'height':1000})
            self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), width)
        page.set_viewport_size({'width':1440, 'height':1100})
        screenshot = os.environ.get('BOTTLE_SCREENSHOT')
        if screenshot:
            page.screenshot(path=screenshot, full_page=True)

    def test_live_sorting_safe_names_compass_and_directions(self):
        page = self.page
        self.live()
        expect(page.locator('.store-title').first).to_have_text('Near & Dear <b>Shop</b>')
        expect(page.locator('.store-title b')).to_have_count(0)
        expect(page.locator('#directionsLink')).to_have_attribute('href', __import__('re').compile('destination_place_id=nearest'))
        expect(page.locator('#directionsLink')).to_have_attribute('target', '_blank')
        page.locator('#sensorBtn').click()
        page.evaluate("""() => {
          const event = new Event('deviceorientationabsolute');
          Object.assign(event,{alpha:90,absolute:true}); window.dispatchEvent(event);
        }""")
        expect(page.locator('#sensorBtn')).to_have_text('Pause compass')
        expect(page.locator('#compassStatus')).to_contain_text('Hold your phone flat')
        page.evaluate("""() => {
          Object.defineProperty(document, 'hidden', {configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        expect(page.locator('#compassStatus')).to_contain_text('North is at the top')
        page.evaluate("""() => {
          Object.defineProperty(document, 'hidden', {configurable:true,value:false});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        page.locator('#sensorBtn').click()
        page.evaluate("""() => {
          const event = new Event('deviceorientationabsolute');
          Object.assign(event,{alpha:90,absolute:true}); window.dispatchEvent(event);
        }""")
        expect(page.locator('#sensorBtn')).to_have_text('Pause compass')
        page.locator('#sensorBtn').click()
        expect(page.locator('#compassStatus')).to_contain_text('North is at the top')
        page.locator('#radiusSelect').select_option('5000')
        page.wait_for_function('window.__radius === 5000')
        expect(page.locator('#appStatus')).to_contain_text('within 5 km')
        page.evaluate("""() => {
          const realNow = Date.now;
          Date.now = () => realNow() + 130000;
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        expect(page.locator('#compassStatus')).to_contain_text('Direction paused')
        expect(page.locator('#compassArrow')).to_have_css('opacity', '0')
        expect(page.locator('#distanceValue')).to_have_text('—')

    def test_permission_denials_have_honest_fallbacks(self):
        page = self.page
        page.evaluate('window.__denyLocation = true')
        page.locator('#locateBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('Location permission is blocked')
        expect(page.locator('.store-card')).to_have_count(0)
        page.evaluate('window.__denyLocation = false; window.__denyCompass = true')
        self.live()
        page.locator('#sensorBtn').click()
        expect(page.locator('#compassStatus')).to_contain_text('permission was denied')
        expect(page.locator('#compassStatus')).to_contain_text('North is at the top')

    def test_failure_empty_results_and_no_automatic_retry_loop(self):
        page = self.page
        page.evaluate('window.__storeError = true')
        page.locator('#locateBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('could not be loaded')
        page.evaluate('window.__fix({coords:{latitude:28.6304,longitude:77.2177,accuracy:12}})')
        self.assertEqual(page.evaluate('window.__searches'), 1)
        page.evaluate('window.__storeError=false; window.__emptySearch=true')
        page.locator('#refreshBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('No liquor stores found')
        expect(page.locator('#distanceValue')).to_have_text('—')

    def test_demo_ignores_late_live_search_and_tipsy_preserves_bearing(self):
        page = self.page
        page.evaluate('window.__deferSearch = true')
        page.locator('#locateBtn').click()
        page.wait_for_function('!!window.__resolveSearch')
        page.locator('#demoBtn').click()
        page.evaluate('window.__resolveSearch([{id:"late",name:"Old live result",lat:0,lng:0}])')
        expect(page.locator('#selectedName')).to_have_text('Oak & Barrel')
        bearing = page.locator('#bearingValue').inner_text()
        page.locator('#tipsyBtn').click()
        expect(page.locator('#tipsyBtn')).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('body')).to_have_class('tipsy')
        expect(page.locator('#bearingValue')).to_have_text(bearing)
        page.locator('#tipsyBtn').click()
        expect(page.locator('#tipsyBtn')).to_have_attribute('aria-pressed', 'false')

    def test_live_search_discards_an_area_the_user_has_left(self):
        page = self.page
        page.evaluate('window.__deferSearch = true')
        page.locator('#locateBtn').click()
        page.wait_for_function('!!window.__resolveSearch')
        page.evaluate("""() => {
          window.__fix({coords:{latitude:28.65,longitude:77.24,accuracy:12}});
          window.__resolveSearch([{id:'old-area',name:'Old area store',lat:28.631,lng:77.218}]);
        }""")
        expect(page.locator('#appStatus')).to_contain_text('You moved while stores were loading')
        expect(page.locator('.store-card')).to_have_count(0)
        expect(page.locator('#compassArrow')).to_have_css('opacity', '0')
        page.evaluate('window.__deferSearch = false')
        page.locator('#refreshBtn').click()
        expect(page.locator('.store-card')).to_have_count(2)

    def test_pwa_install_guidance_and_native_prompt(self):
        page = self.page
        page.locator('#installBtn').click()
        expect(page.locator('#installDialog')).to_be_visible()
        expect(page.locator('#installDialog')).to_contain_text('SAFARI')
        expect(page.locator('#installDialog')).to_contain_text('CHROME')
        page.locator('#closeInstallBtn').click()
        page.evaluate("""() => {
          const event = new Event('beforeinstallprompt', {cancelable:true});
          event.prompt = async () => {window.__installPrompted=true;};
          event.userChoice = Promise.resolve({outcome:'accepted'});
          window.dispatchEvent(event);
        }""")
        page.locator('#installBtn').click()
        page.wait_for_function('window.__installPrompted === true')
        expect(page.locator('#installBtn')).not_to_be_visible()

    def test_service_worker_offline_launch_and_manifest(self):
        page = self.page
        page.evaluate('navigator.serviceWorker.ready')
        page.wait_for_function('!!navigator.serviceWorker.controller')
        manifest = page.evaluate("fetch('./manifest.webmanifest').then(r=>r.json())")
        self.assertEqual(manifest['display'], 'standalone')
        self.assertEqual(manifest['scope'], './')
        self.assertTrue(any(i['sizes']=='192x192' for i in manifest['icons']))
        self.assertTrue(any(i['sizes']=='512x512' and i['purpose']=='maskable' for i in manifest['icons']))
        for icon in manifest['icons']:
            self.assertEqual(page.request.get(self.url+icon['src']).status, 200)
        cache_urls = page.evaluate("caches.keys().then(async names => (await Promise.all(names.map(async name => (await (await caches.open(name)).keys()).map(r=>r.url)))).flat())")
        self.assertTrue(any(url.endswith('/app.mjs') for url in cache_urls))
        self.assertFalse(any('googleapis' in url or '/api/' in url for url in cache_urls))
        self.context.set_offline(True)
        page.reload(wait_until='load')
        expect(page.locator('#pageTitle')).to_be_visible()
        page.locator('#demoBtn').click()
        expect(page.locator('.store-card')).to_have_count(3)
        expect(page.locator('#modeBadge')).to_contain_text('FICTIONAL')


if __name__ == '__main__':
    unittest.main(verbosity=2)
