"""Full application checks: actual WebGL, camera test feed, SW; mocked GPS and OSM HTTP."""
import base64
import functools
import http.server
import json
import os
import re
from pathlib import Path
import shutil
import threading
import unittest
from playwright.sync_api import sync_playwright, expect

APP = Path(__file__).resolve().parents[1]
PIXEL = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')
GEO_AND_MEDIA = """
window.__watches=0;window.__clears=0;window.__trackStops=0;
Object.defineProperty(navigator,'geolocation',{value:{
 watchPosition(success,error){window.__watches++;window.__fix=success;window.__geoError=error;
 setTimeout(()=>window.__denyLocation?error({code:1}):success({coords:{latitude:28.6304,longitude:77.2177,accuracy:12}}),10);return window.__watches;},
 clearWatch(){window.__clears++;}
}});
window.DeviceOrientationEvent=class extends Event {};
window.DeviceOrientationEvent.requestPermission=()=>Promise.resolve(window.__denySensors?'denied':'granted');
if(navigator.mediaDevices?.getUserMedia){
 const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
 navigator.mediaDevices.getUserMedia=async constraints=>{
  if(window.__denyCamera)throw new DOMException('Camera denied','NotAllowedError');
  const stream=await original(constraints);
  for(const track of stream.getTracks()){
   const stop=track.stop.bind(track);track.stop=()=>{window.__trackStops++;stop();};
   const settings=track.getSettings.bind(track);track.getSettings=()=>({...settings(),facingMode:window.__facing||'environment'});
  }
  return stream;
 };
}
"""
STORES = [
 {'type':'node','id':2,'lat':28.637,'lon':77.22,'tags':{'name':'Farther Store','shop':'alcohol','addr:street':'Second Avenue'}},
 {'type':'node','id':1,'lat':28.631,'lon':77.218,'tags':{'name':'Near & Dear <b>Shop</b>','shop':'alcohol','addr:street':'First Avenue'}},
]

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

class BrowserChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(QuietHandler,directory=str(APP.parent)))
        threading.Thread(target=cls.server.serve_forever,daemon=True).start()
        cls.url=f'http://127.0.0.1:{cls.server.server_port}/bottle-compass/'
        cls.playwright=sync_playwright().start()
        cls.browser=cls.playwright.chromium.launch(headless=True,executable_path=shutil.which('chromium'),args=[
            '--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',
            '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    @classmethod
    def tearDownClass(cls):
        cls.browser.close();cls.playwright.stop();cls.server.shutdown();cls.server.server_close()
    def setUp(self):
        self.context=self.browser.new_context(viewport={'width':1440,'height':1000},reduced_motion='reduce')
        self.context.grant_permissions(['camera'])
        self.page=self.context.new_page();self.errors=[];self.searches=[];self.tile_requests=[]
        self.fail_search=False;self.empty_search=False;self.defer_search=False;self.pending=[]
        self.page.on('pageerror',lambda error:self.errors.append(str(error)))
        self.page.route('https://overpass-api.de/api/interpreter',self.search_response)
        self.page.route('https://tile.openstreetmap.org/**',self.tile_response)
        self.page.add_init_script(GEO_AND_MEDIA)
        self.page.goto(self.url)
        expect(self.page.locator('body')).to_have_attribute('data-renderer','ready')
    def tearDown(self):
        errors=self.errors[:];self.page.unroute_all(behavior='ignoreErrors');self.context.close();self.assertEqual(errors,[],'Unexpected browser exception')
    def search_response(self,route):
        self.searches.append(route.request.post_data)
        if self.defer_search:self.pending.append(route);return
        if self.fail_search:route.fulfill(status=503,body='Busy');return
        route.fulfill(status=200,content_type='application/json',body=json.dumps({'elements':[] if self.empty_search else STORES}))
    def tile_response(self,route):
        self.tile_requests.append(route.request.url)
        route.fulfill(status=200,content_type='image/png',body=PIXEL)
    def live(self):
        self.page.locator('#locateBtn').click()
        expect(self.page.locator('.store-card')).to_have_count(2)
    def orientation(self,alpha=0,beta=90,gamma=0):
        self.page.evaluate("""({alpha,beta,gamma})=>{const e=new Event('deviceorientationabsolute');Object.assign(e,{absolute:true,alpha,beta,gamma});window.dispatchEvent(e)}""",{'alpha':alpha,'beta':beta,'gamma':gamma})
    def camera(self):
        self.page.locator('#cameraViewBtn').click()
        expect(self.page.locator('body')).to_have_attribute('data-view','camera',timeout=15000)
    def test_real_3d_demo_selection_and_responsive_layout(self):
        page=self.page
        self.assertTrue(page.evaluate("!!document.querySelector('#sceneCanvas').getContext('webgl2')"))
        self.assertGreater(page.locator('#sceneCanvas').evaluate('(c)=>c.width'),100)
        page.locator('#demoBtn').click()
        expect(page.locator('#modeBadge')).to_contain_text('FICTIONAL')
        expect(page.locator('#selectedName')).to_have_text('Oak & Barrel')
        expect(page.locator('.store-card')).to_have_count(3)
        self.assertEqual(self.searches,[]);self.assertEqual(self.tile_requests,[])
        self.assertEqual(page.evaluate('window.__watches'),0)
        page.locator('#storesBtn').click()
        expect(page.locator('#storesDialog')).to_be_visible()
        page.locator('.store-card').nth(1).click()
        expect(page.locator('#selectedName')).to_have_text('The Bottle Shop')
        expect(page.locator('#storesDialog')).not_to_be_visible()
        expect(page.locator('#directionsLink')).to_have_attribute('aria-disabled','true')
        for width,height in [(1440,1000),(768,1024),(390,844),(320,700)]:
            page.set_viewport_size({'width':width,'height':height})
            self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'),width)
            self.assertLessEqual(page.locator('#locateBtn').bounding_box()['y']+page.locator('#locateBtn').bounding_box()['height'],height)
        screenshot=os.environ.get('BOTTLE_SCREENSHOT')
        if screenshot:
            page.set_viewport_size({'width':1440,'height':1000});page.locator('#helpBtn').focus();page.locator('#helpBtn').blur()
            Path(screenshot).write_bytes(page.screenshot())
    def test_live_free_search_sorting_safe_names_and_route(self):
        self.live();page=self.page
        expect(page.locator('.store-title').first).to_have_text('Near & Dear <b>Shop</b>')
        expect(page.locator('.store-title b')).to_have_count(0)
        self.assertEqual(len(self.searches),1);self.assertIn('shop',self.searches[0]);self.assertNotIn('key=',self.searches[0])
        expect(page.locator('#directionsLink')).to_have_attribute('aria-disabled','false')
        self.assertIn('destination=28.631',page.locator('#directionsLink').get_attribute('href'))
        page.locator('#storesBtn').click();page.locator('#radiusSelect').select_option('5000')
        expect(page.locator('#appStatus')).to_contain_text('nearby stores')
        page.wait_for_function('document.querySelector("#refreshBtn").disabled === false')
        self.assertEqual(len(self.searches),2)
    def test_denied_location_and_sensors_have_honest_fallbacks(self):
        page=self.page;page.evaluate('window.__denyLocation=true');page.locator('#locateBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('Location is blocked')
        expect(page.locator('.store-card')).to_have_count(0)
        page.evaluate('window.__denyLocation=false;window.__denySensors=true');self.live()
        page.locator('#sensorBtn').click()
        expect(page.locator('#compassStatus')).to_contain_text('denied')
        expect(page.locator('#headingValue')).to_have_text('NORTH UP')
    def test_camera_beacon_alignment_pose_and_track_cleanup(self):
        page=self.page;page.locator('#demoBtn').click();self.camera()
        # Demo bearing is approximately36degrees; point the rear camera NE.
        self.orientation(alpha=324)
        expect(page.locator('#arBeacon')).to_be_visible()
        expect(page.locator('#arName')).to_have_text('Oak & Barrel')
        expect(page.locator('#arAlignment')).to_contain_text('facing your store')
        self.orientation(alpha=324,beta=20)
        expect(page.locator('#arBeacon')).not_to_be_visible()
        expect(page.locator('#arAlignment')).to_contain_text('upright and level')
        self.orientation(alpha=144)
        expect(page.locator('#arBeacon')).not_to_be_visible()
        expect(page.locator('#arEdgeCue')).to_be_visible()
        page.locator('#mapViewBtn').click()
        expect(page.locator('body')).to_have_attribute('data-view','map')
        self.assertTrue(page.evaluate('document.querySelector("#cameraVideo").srcObject === null'))
        self.assertGreaterEqual(page.evaluate('window.__trackStops'),1)
    def test_camera_denial_and_front_camera_cannot_fake_alignment(self):
        page=self.page;page.locator('#demoBtn').click();page.evaluate('window.__denyCamera=true')
        page.locator('#cameraViewBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('denied')
        expect(page.locator('body')).to_have_attribute('data-view','map')
        page.evaluate('window.__denyCamera=false;window.__facing="user"');self.camera();self.orientation(alpha=324)
        expect(page.locator('#arBeacon')).not_to_be_visible()
        expect(page.locator('#arAlignment')).to_contain_text('could not be verified')
    def test_background_releases_camera_and_stale_location_hides_guidance(self):
        page=self.page;self.live();self.camera();self.orientation()
        page.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('body')).to_have_attribute('data-view','map')
        self.assertTrue(page.evaluate('document.querySelector("#cameraVideo").srcObject === null'))
        page.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_function('window.__watches === 2');page.wait_for_timeout(50)
        page.evaluate("const realNow=Date.now;Date.now=()=>realNow()+130000;document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('#compassStatus')).to_contain_text('stale')
        expect(page.locator('#distanceValue')).to_have_text('—')
    def test_search_failures_do_not_loop_and_demo_ignores_late_results(self):
        page=self.page;self.fail_search=True;page.locator('#locateBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('busy or unavailable')
        page.evaluate('window.__fix({coords:{latitude:28.6304,longitude:77.2177,accuracy:12}})')
        self.assertEqual(len(self.searches),1)
        self.fail_search=False;self.empty_search=True
        page.locator('#storesBtn').click();page.locator('#refreshBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('No liquor stores mapped')
        page.locator('#closeStoresBtn').click();self.defer_search=True;self.empty_search=False
        page.locator('#locateBtn').click();page.wait_for_timeout(100)
        self.assertTrue(self.pending)
        page.locator('#demoBtn').click()
        for route in self.pending:
            try:route.fulfill(status=200,content_type='application/json',body=json.dumps({'elements':STORES}))
            except Exception:pass
        expect(page.locator('#selectedName')).to_have_text('Oak & Barrel')
    def test_tipsy_reduced_motion_and_install_guide(self):
        page=self.page;page.locator('#demoBtn').click();bearing=page.locator('#bearingValue').inner_text()
        page.locator('#tipsyBtn').click();expect(page.locator('body')).to_have_class(re.compile(r'\btipsy\b'))
        expect(page.locator('#bearingValue')).to_have_text(bearing)
        self.assertTrue(page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"))
        page.locator('#installBtn').click();expect(page.locator('#installDialog')).to_be_visible()
        expect(page.locator('#installDialog')).to_contain_text('SAFARI');page.locator('#closeInstallBtn').click()
        page.evaluate("const e=new Event('beforeinstallprompt',{cancelable:true});e.prompt=async()=>{window.__prompted=true};e.userChoice=Promise.resolve({outcome:'accepted'});window.dispatchEvent(e)")
        page.locator('#installBtn').click();page.wait_for_function('window.__prompted===true')
        expect(page.locator('#installBtn')).not_to_be_visible()
    def test_actual_service_worker_caches_3d_shell_and_offline_launch(self):
        page=self.page;page.evaluate('navigator.serviceWorker.ready');page.wait_for_function('!!navigator.serviceWorker.controller')
        manifest=page.evaluate("fetch('./manifest.webmanifest').then(r=>r.json())")
        self.assertEqual(manifest['display'],'standalone')
        urls=page.evaluate("caches.keys().then(async names=>(await Promise.all(names.map(async name=>(await(await caches.open(name)).keys()).map(r=>r.url)))).flat())")
        self.assertTrue(any(u.endswith('/three.module.min.js') for u in urls))
        self.assertTrue(any(u.endswith('/three.core.min.js') for u in urls))
        self.assertFalse(any('overpass' in u or 'tile.openstreetmap' in u for u in urls))
        self.context.set_offline(True);page.reload(wait_until='load')
        expect(page.locator('body')).to_have_attribute('data-renderer','ready')
        page.locator('#demoBtn').click();expect(page.locator('.store-card')).to_have_count(3)
    def test_webgl_unavailable_keeps_accessible_bottle_and_controls(self):
        self.page.add_init_script("const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return /webgl/.test(type)?null:original.call(this,type,...args)}")
        self.page.reload();expect(self.page.locator('body')).to_have_attribute('data-renderer','fallback')
        expect(self.page.locator('#bottleFallback')).to_be_visible()
        self.page.locator('#demoBtn').click();expect(self.page.locator('#selectedName')).to_have_text('Oak & Barrel')

if __name__=='__main__':unittest.main(verbosity=2)
