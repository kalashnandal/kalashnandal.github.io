"""Full application checks: actual WebGL, camera test feed, SW; mocked GPS and Google Maps/Places."""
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
from urllib.parse import urlparse, parse_qs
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
GOOGLE_STUB = "(() => {\n window.__placesRequests=[];window.__imports=[];window.__mapResizes=0;\n const instances=[];\n class MockMap {\n  constructor(container,options){\n   this.container=container;this.zoom=options.zoom;this.center=options.center;this.options=options;this.markers=[];\n   this.layer=document.createElement('div');this.layer.style.cssText='position:absolute;inset:0;background:linear-gradient(25deg,transparent 48%,#39403b 49%,#39403b 51%,transparent 52%),repeating-linear-gradient(0deg,#242e29 0 95px,#3b4540 96px 99px),repeating-linear-gradient(90deg,transparent 0 95px,#3b4540 96px 99px)';\n   container.append(this.layer);\n   const copyright=document.createElement('div');copyright.className='test-google-copyright';copyright.textContent='Google Maps · Map data';copyright.style.cssText='position:absolute;bottom:3px;left:8px;color:white;font:12px Arial;background:#18221d;padding:4px';container.append(copyright);\n   instances.push(this);window.__mapOptions=options;\n  }\n  fitBounds(bounds,padding){this.padding=padding;if(bounds.points.length){this.center={lat:bounds.points.reduce((s,p)=>s+p.lat,0)/bounds.points.length,lng:bounds.points.reduce((s,p)=>s+p.lng,0)/bounds.points.length};this.layout();}}\n  setCenter(value){this.center=value;this.layout();}panTo(value){this.setCenter(value);window.__recentered=true;}\n  setZoom(value){this.zoom=value;window.__zoom=value;this.layout();}getZoom(){return this.zoom;}\n  layout(){for(const marker of this.markers)marker.layout();}\n }\n class MockMarker {\n  constructor(options){this.content=options.content;this.position=options.position;this.title=options.title;this._map=null;this.map=options.map;}\n  get map(){return this._map;}\n  set map(value){if(this._map)this._map.markers=this._map.markers.filter(m=>m!==this);this.content?.remove();this._map=value;if(value){value.markers.push(this);value.layer.append(this.content);this.content.title=this.title;this.content.style.position='absolute';this.layout();}}\n  layout(){if(!this._map)return;this.content.style.left=(50+(this.position.lng-this._map.center.lng)*10000)+'%';this.content.style.top=(50-(this.position.lat-this._map.center.lat)*10000)+'%';}\n  addListener(name,callback){this.content.addEventListener(name,callback);return{remove:()=>this.content.removeEventListener(name,callback)};}\n }\n class Bounds {constructor(){this.points=[];}extend(p){this.points.push(p);}isEmpty(){return !this.points.length;}}\n const places=()=>[\n  {id:'google-far',displayName:'Farther Store',formattedAddress:'Second Avenue',location:{lat:28.637,lng:77.22},businessStatus:'OPERATIONAL'},\n  {id:'google-near',displayName:'Near & Dear <b>Shop</b>',formattedAddress:'First Avenue',location:{lat:28.631,lng:77.218},businessStatus:'OPERATIONAL',attributions:[{provider:'Fixture provider',providerURI:'https://example.com/data'}]},\n ];\n const Place={async searchNearby(request){\n  window.__placesRequests.push(request);\n  if(window.__failSearch)throw new Error('simulated Google failure');\n  if(window.__deferSearch)return new Promise(resolve=>window.__resolveSearch=resolve);\n  return{places:window.__emptySearch?[]:places()};\n }};\n window.google={maps:{ColorScheme:{DARK:'DARK'},LatLngBounds:Bounds,event:{clearInstanceListeners(){},trigger(){window.__mapResizes++;}},async importLibrary(name){window.__imports.push(name);if(name==='maps')return{Map:MockMap};if(name==='marker')return{AdvancedMarkerElement:MockMarker};if(name==='places')return{Place,SearchNearbyRankPreference:{DISTANCE:'DISTANCE'}};return{};}}};\n})();\n"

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
        self.page=self.context.new_page();self.errors=[];self.forbidden=[]
        self.page.on('pageerror',lambda error:self.errors.append(str(error)))
        self.page.on('request',lambda request:self.forbidden.append(request.url) if 'overpass' in request.url or 'tile.openstreetmap' in request.url else None)
        self.page.add_init_script(GOOGLE_STUB)
        self.page.add_init_script(GEO_AND_MEDIA)
        self.page.goto(self.url)
        expect(self.page.locator('body')).to_have_attribute('data-renderer','ready')
        expect(self.page.locator('body')).to_have_attribute('data-map-state','ready')
    @property
    def searches(self):return self.page.evaluate('window.__placesRequests')
    def tearDown(self):
        errors=self.errors[:];forbidden=self.forbidden[:];self.page.unroute_all(behavior='ignoreErrors');self.context.close()
        self.assertEqual(errors,[],'Unexpected browser exception');self.assertEqual(forbidden,[],'Unexpected non-Google provider request')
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
        self.assertEqual(self.searches,[]);self.assertEqual(self.page.evaluate("window.__imports.sort()"),["maps","marker","places"])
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
    def test_google_places_search_sorting_safe_names_and_route(self):
        self.live();page=self.page
        expect(page.locator('.store-title').first).to_have_text('Near & Dear <b>Shop</b>')
        expect(page.locator('.store-title b')).to_have_count(0)
        self.assertEqual(len(self.searches),1);self.assertEqual(self.searches[0]['includedTypes'],['liquor_store']);self.assertEqual(self.searches[0]['rankPreference'],'DISTANCE')
        expect(page.locator('#directionsLink')).to_have_attribute('aria-disabled','false')
        self.assertIn('destination=28.631',page.locator('#directionsLink').get_attribute('href'))
        self.assertIn('destination_place_id=google-near',page.locator('#directionsLink').get_attribute('href'))
        footer=page.locator('.test-google-copyright').bounding_box();panel=page.locator('.bottom-cluster').bounding_box()
        self.assertLessEqual(footer['y']+footer['height'],panel['y'])
        page.locator('#zoomInBtn').click();page.wait_for_function('!!window.__zoom')
        page.locator('#recenterBtn').click();page.wait_for_function('window.__recentered === true')
        expect(page.locator('#mapAttribution')).to_be_visible()
        self.assertEqual(page.locator('#mapAttribution').evaluate('(n)=>getComputedStyle(n).fontSize'),'12px')

        page.locator('#storesBtn').click();page.locator('#radiusSelect').select_option('5000')
        expect(page.locator('#appStatus')).to_contain_text('nearby stores')
        expect(page.locator('#providerAttributions')).to_contain_text('Fixture provider')
        expect(page.locator('.google-attribution')).to_be_visible()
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
        expect(page.locator('#mapAttribution')).to_be_visible()
        self.assertEqual(page.locator('#mapAttribution').evaluate('(n)=>getComputedStyle(n).fontSize'),'12px')
        page.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('body')).to_have_attribute('data-view','map')
        self.assertTrue(page.evaluate('document.querySelector("#cameraVideo").srcObject === null'))
        page.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_function('window.__watches === 2');page.wait_for_timeout(50)
        page.evaluate("const realNow=Date.now;Date.now=()=>realNow()+130000;document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('#compassStatus')).to_contain_text('stale')
        expect(page.locator('#distanceValue')).to_have_text('—')
    def test_search_failures_do_not_loop_and_demo_ignores_late_results(self):
        page=self.page;page.evaluate('window.__failSearch=true');page.locator('#locateBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('Nearby stores could not be loaded')
        page.evaluate('window.__fix({coords:{latitude:28.6304,longitude:77.2177,accuracy:12}})')
        self.assertEqual(len(self.searches),1)
        page.evaluate('window.__failSearch=false;window.__emptySearch=true')
        page.locator('#storesBtn').click();page.locator('#refreshBtn').click()
        expect(page.locator('#appStatus')).to_contain_text('No liquor stores found')
        page.locator('#closeStoresBtn').click();page.evaluate('window.__deferSearch=true;window.__emptySearch=false')
        page.locator('#locateBtn').click();page.wait_for_function('!!window.__resolveSearch')
        page.locator('#demoBtn').click()
        page.evaluate('window.__resolveSearch({places:[]})')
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
        self.assertTrue(any(u.endswith('/google-map.mjs') for u in urls));self.assertFalse(any('googleapis' in u for u in urls))
        self.context.set_offline(True);page.reload(wait_until='load')
        expect(page.locator('body')).to_have_attribute('data-renderer','ready')
        page.locator('#demoBtn').click();expect(page.locator('.store-card')).to_have_count(3)
    def test_bootstrap_reads_existing_app_configuration_and_loads_google(self):
        self.page.close();self.page=self.context.new_page();page=self.page;keys=[];config_reads=[]
        page.on('pageerror',lambda error:self.errors.append(str(error)))
        page.add_init_script(GEO_AND_MEDIA)
        def config_response(route):
            config_reads.append(route.request.url)
            route.fulfill(status=200,content_type='text/html',body="<script>window.__neverAgainExecuted=true;boot({key:'fixture-browser-key'});</script>")
        def google_response(route):
            params=parse_qs(urlparse(route.request.url).query);keys.append(params['key'][0])
            callback=params['callback'][0]
            route.fulfill(status=200,content_type='text/javascript',body=GOOGLE_STUB+'\nwindow['+json.dumps(callback)+']();')
        page.route('**/never-again/index.html',config_response)
        page.route('https://maps.googleapis.com/maps/api/js?**',google_response)
        page.goto(self.url)
        expect(page.locator('body')).to_have_attribute('data-map-state','ready',timeout=15000)
        self.assertEqual(keys,['fixture-browser-key']);self.assertEqual(len(config_reads),1)
        self.assertFalse(page.evaluate('window.__neverAgainExecuted === true'))
        self.assertEqual(page.evaluate('window.__imports.sort()'),['maps','marker','places'])

    def test_webgl_unavailable_keeps_accessible_bottle_and_controls(self):
        self.page.add_init_script("const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return /webgl/.test(type)?null:original.call(this,type,...args)}")
        self.page.reload();expect(self.page.locator('body')).to_have_attribute('data-renderer','fallback')
        expect(self.page.locator('#bottleFallback')).to_be_visible()
        self.page.locator('#demoBtn').click();expect(self.page.locator('#selectedName')).to_have_text('Oak & Barrel')

if __name__=='__main__':unittest.main(verbosity=2)
