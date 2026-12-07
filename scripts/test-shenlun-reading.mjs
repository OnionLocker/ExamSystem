// Uses the installed Python Playwright and Chromium; all API responses are fixtures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script type="module">
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import ShenlunHome from '/src/shenlun/ShenlunHome.jsx';import '/src/index.css';
function App(){const[fullscreen,setFullscreen]=useState(false);return React.createElement('div',{style:{height:fullscreen?'100%':'auto'}},React.createElement(ShenlunHome,{fullscreen,onToggleFullscreen:()=>setFullscreen(v=>!v)}))}
createRoot(document.getElementById('root')).render(React.createElement(App));
</script></body></html>`;
const server = await createServer({
  root, configFile: false,
  plugins: [react(), tailwindcss(), {
    name: 'shenlun-reading-test',
    configureServer(vite) {
      vite.middlewares.use('/__reading_test', async (_req, res, next) => {
        try {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(await vite.transformIndexHtml('/__reading_test', html));
        } catch (error) { next(error); }
      });
    },
  }],
  server: { host: '127.0.0.1', port: 0 },
});

try {
  await server.listen();
  const testUrl = `http://127.0.0.1:${server.httpServer.address().port}/__reading_test`;
  const child = spawn('python3', ['-u', '-c', String.raw`
import json, os
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

def material(no, text):
    return {'id':f'M{no}', 'title':f'材料{no}', 'paragraphs':[{'id':f'M{no}-1','text':text}]}
question = {'id':101,'no':1,'qtype':'归纳概括','prompt':'概括材料一的具体做法。',
            'requirements':{'score':20,'words_max':200,'material_ids':['M1']},
            'draft':None,'last_graded':None,'attempts':[]}
papers = {
    'paper-a': {'id':'paper-a','title':'甲卷：多篇材料','kind':'ai','question_count':2,'total_score':40,
                'time_limit_min':150,'questions':[question,{**question,'id':102,'no':2,'qtype':'提出对策'}],
                'submissions':[], 'source_note':'甲卷材料来源说明',
                'materials':[material(1,'甲卷第一篇：修复村道。'),material(2,'甲卷第二篇：建设冷链。'),
                             material(3,'甲卷第三篇：稳定供水供电。' * 240)]},
    'paper-b': {'id':'paper-b','title':'乙卷：单篇特训','kind':'ai','question_count':1,'total_score':20,
                'time_limit_min':150,'questions':[{**question,'id':201}],'submissions':[],
                'materials':[material(1,'乙卷唯一材料：发展特色产业。')]},
    'paper-empty': {'id':'paper-empty','title':'空材料卷','kind':'ai','question_count':0,'total_score':0,
                    'questions':[],'materials':[],'submissions':[]},
}
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--no-sandbox'])
    context = browser.new_context(viewport={'width':1366,'height':900})
    context.add_init_script("""(() => {
      const setItem = Storage.prototype.setItem;
      window.seedLegacyScratch = (key, strokes) => setItem.call(localStorage, key, JSON.stringify(strokes));
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('shenlun.scratch.')) throw new DOMException('Storage full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    })()""")
    page = context.new_page()
    page.set_default_timeout(10000)
    requests, errors, held = [], [], []
    flags = {'hold_a':False,'fail_list':False,'empty_list':False}
    page.on('pageerror', lambda error: errors.append(str(error)))
    def respond(route):
        path = urlsplit(route.request.url).path
        requests.append((route.request.method,path))
        if route.request.method != 'GET':
            route.fulfill(status=500,json={'error':'Unexpected write request'});return
        if path == '/api/kv':
            route.fulfill(json={});return
        if path == '/api/shenlun/papers':
            route.fulfill(status=503 if flags['fail_list'] else 200,json={'error':'读取失败'} if flags['fail_list'] else {'papers':[] if flags['empty_list'] else list(papers.values())});return
        if path.startswith('/api/shenlun/papers/'):
            key = path.rsplit('/',1)[1]
            if key == 'paper-a' and flags['hold_a']:
                held.append(route);return
            route.fulfill(json=papers[key]);return
        if path.startswith('/api/shenlun/questions/'):
            route.fulfill(json={**question,'id':int(path.rsplit('/',1)[1])});return
        route.fulfill(status=404,json={'error':'Unknown fixture endpoint'})
    context.route('**/api/**',respond)
    page.goto(os.environ['SHENLUN_READING_TEST_URL'],wait_until='domcontentloaded',timeout=60000)
    key = 'shenlun.scratch.paper-a'
    legacy = {'surface':'shenlun-scratch','k':'pen','c':'#1a1a1a','pts':[[0.3,0.3,0.5],[0.4,0.4,0.5]]}
    page.evaluate('([key,stroke]) => window.seedLegacyScratch(key,[stroke])', [key,legacy])
    page.evaluate("localStorage.setItem('shenlun.timer.paper-a',JSON.stringify({elapsed:42,running:true}))")
    timer = page.evaluate("localStorage.getItem('shenlun.timer.paper-a')")
    page.get_by_role('button',name='材料阅读',exact=True).click()
    page.get_by_text('甲卷第一篇：修复村道。',exact=True).wait_for()
    assert page.locator('[data-material-id]').count() == 3
    assert page.locator('[data-material-id].opacity-40').count() == 0
    assert not page.get_by_title('整套计时').count()
    assert not page.get_by_role('button',name='加照片',exact=True).count()
    assert not page.get_by_role('button',name='交卷',exact=False).count()
    page.wait_for_timeout(1100)
    assert page.evaluate("localStorage.getItem('shenlun.timer.paper-a')") == timer
    assert not any('/questions/' in path for _,path in requests)
    print('PASS all materials visible without questions, uploads, submissions or timer changes')
    page.get_by_role('button',name='材料2',exact=True).click()
    assert page.locator('[data-material-id]').count() == 1
    assert page.locator('[data-material-id]').get_attribute('data-material-id') == 'M2'
    page.get_by_text('甲卷材料来源说明',exact=True).wait_for()
    page.get_by_role('button',name='全部材料（3篇）',exact=True).click()
    assert page.locator('[data-material-id]').count() == 3
    page.get_by_role('button',name='全屏',exact=True).click()
    page.set_viewport_size({'width':820,'height':1180})
    page.get_by_role('button',name='材料3',exact=True).click()
    body = page.get_by_label('材料正文',exact=True)
    body.evaluate('e=>e.scrollTop=500')
    assert body.evaluate('e=>e.scrollTop') > 0
    page.get_by_role('button',name='材料1',exact=True).click()
    assert body.evaluate('e=>e.scrollTop') == 0
    assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
    page.get_by_role('button',name='退出全屏',exact=True).click()
    print('PASS material directory, source note, fullscreen, tablet layout and scroll reset')
    picker = page.get_by_label('阅读试卷',exact=True)
    picker.select_option('paper-b')
    page.get_by_text('乙卷唯一材料：发展特色产业。',exact=True).wait_for()
    assert page.locator('[data-material-id]').count() == 1
    assert page.get_by_role('button',name='全部材料（1篇）',exact=True).is_visible()
    flags['hold_a'] = True
    picker.select_option('paper-a')
    page.get_by_role('status',name='加载材料',exact=True).wait_for()
    assert not page.locator('[data-material-id]').count(), 'must hide stale paper content'
    picker.select_option('paper-b')
    page.get_by_text('乙卷唯一材料：发展特色产业。',exact=True).wait_for()
    assert held
    held.pop().fulfill(json=papers['paper-a'])
    flags['hold_a'] = False
    page.wait_for_timeout(100)
    assert picker.input_value() == 'paper-b'
    assert not page.get_by_text('甲卷第一篇：修复村道。',exact=True).count()
    picker.select_option('paper-empty')
    page.get_by_text('这份试卷还没有已保存的材料。',exact=True).wait_for()
    print('PASS paper switching, single/empty materials and late-response isolation')
    picker.select_option('paper-a')
    page.get_by_text('甲卷第一篇：修复村道。',exact=True).wait_for()
    page.get_by_role('button',name='进入答题',exact=True).click()
    page.get_by_text(question['prompt'],exact=True).wait_for()
    assert page.get_by_role('button',name='加照片',exact=True).is_visible()
    page.get_by_title('整套计时').wait_for()
    page.get_by_role('button',name='材料阅读',exact=True).click()
    page.get_by_text('甲卷第一篇：修复村道。',exact=True).wait_for()
    elapsed = page.evaluate("localStorage.getItem('shenlun.timer.paper-a')")
    page.wait_for_timeout(1100)
    assert page.evaluate("localStorage.getItem('shenlun.timer.paper-a')") == elapsed
    assert page.locator('[data-material-id]').count() == 3
    page.get_by_role('button',name='试卷列表',exact=True).click()
    page.get_by_role('button',name='看材料',exact=True).nth(1).click()
    page.get_by_text('乙卷唯一材料：发展特色产业。',exact=True).wait_for()
    assert page.get_by_label('阅读试卷',exact=True).input_value() == 'paper-b'
    print('PASS existing answer flow, entering reading pauses timer, per-paper reading entry')

    page.get_by_role('button',name='试卷列表',exact=True).click()
    page.get_by_text('甲卷：多篇材料',exact=True).click()
    page.set_viewport_size({'width':1180,'height':820})
    page.get_by_role('button',name='全屏',exact=True).click()
    toggle_scratch = page.get_by_role('button',name='草稿纸',exact=True)
    toggle_scratch.click()
    scratch = page.get_by_role('complementary',name='草稿纸',exact=True)
    canvas = scratch.get_by_label('草稿绘画区域',exact=True)
    materials = page.get_by_role('region',name='答题材料',exact=True)
    material_canvas = materials.get_by_label('草稿绘画区域',exact=True)
    material = page.locator('[data-material-id="M1"]')
    assert material.bounding_box()['x'] + material.bounding_box()['width'] <= scratch.bounding_box()['x']
    scratch_surface, material_surface = 'shenlun-scratch', 'shenlun-material'
    wait_for_stored_ink = """async ({key, count, surface, kind}) => {
      const { loadScratch } = await import('/src/shenlun/scratchStorage.js');
      const strokes = await loadScratch(key);
      const matches = strokes.filter(stroke => (!surface || stroke.surface === surface) && (!kind || stroke.k === kind));
      return matches.length === count;
    }"""
    def wait_stored(count, surface=None, kind=None, paper_key=key):
        page.wait_for_function(wait_for_stored_ink, arg={'key':paper_key,'count':count,'surface':surface,'kind':kind})
    pixel_has_ink = """(surface) => {
      const canvas = document.querySelector('[data-draft-surface="' + surface + '"]');
      if (!canvas) return false;
      const ratio = canvas.width / canvas.clientWidth;
      return canvas.getContext('2d').getImageData(55 * ratio, 65 * ratio, 1, 1).data[3] > 0;
    }"""
    cdp = page.context.new_cdp_session(page)
    def write_with_pen(target):
        rect = target.bounding_box()
        assert rect['height'] >= 100
        for event_type, dx, dy, buttons in [('mousePressed',35,45,1),('mouseMoved',55,65,1),
                                           ('mouseMoved',75,85,1),('mouseReleased',75,85,0)]:
            cdp.send('Input.dispatchMouseEvent', {'type':event_type,'x':rect['x']+dx,'y':rect['y']+dy,
                     'pointerType':'pen','button':'none' if event_type == 'mouseMoved' else 'left',
                     'buttons':buttons,'clickCount':1,'force':0.5 if buttons else 0})

    page.wait_for_function('(key) => localStorage.getItem(key) === null', arg=key)
    wait_stored(1, scratch_surface)
    write_with_pen(canvas)
    page.wait_for_function(pixel_has_ink, arg=scratch_surface)
    wait_stored(2, scratch_surface)
    assert not page.evaluate(pixel_has_ink, material_surface)
    write_with_pen(material_canvas)
    page.wait_for_function(pixel_has_ink, arg=material_surface)
    wait_stored(1, material_surface)
    assert scratch.get_by_role('alert').count() == 0

    rect = material_canvas.bounding_box()
    for event_type, dy in [('touchStart', 320), ('touchMove', 240), ('touchMove', 160)]:
        touches = [{'id':i,'x':rect['x']+dx,'y':rect['y']+dy} for i,dx in enumerate([145,185])]
        cdp.send('Input.dispatchTouchEvent', {'type':event_type, 'touchPoints': touches})
    assert materials.evaluate('el => el.scrollTop') > 0, 'two fingers scroll the material under the ink'
    # Pause before lifting so the gesture ends without inertial scrolling.
    page.wait_for_timeout(120)
    cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd', 'touchPoints':[]})
    materials.evaluate('el => el.scrollTop = 500')
    page.wait_for_function("""() => parseInt(document.querySelector('[data-draft-surface="shenlun-material"]').style.top, 10) > 128""")
    assert not page.evaluate(pixel_has_ink, material_surface), 'the ink scrolls out with its material'
    materials.evaluate('el => el.scrollTop = 0')
    page.wait_for_function(pixel_has_ink, arg=material_surface)

    page.get_by_role('button',name='2. 提出对策',exact=False).click()
    assert page.evaluate(pixel_has_ink, scratch_surface)
    assert page.evaluate(pixel_has_ink, material_surface)
    page.locator('[data-material-id="M3"]').evaluate('el => el.scrollIntoView({block: "start"})')
    reading_top = materials.evaluate('el => { el.scrollTop += 180; return el.scrollTop }')
    assert reading_top > 0
    page.get_by_role('button',name='题目',exact=True).click()
    page.get_by_role('button',name='加照片',exact=True).wait_for()
    assert canvas.is_visible()
    page.get_by_role('button',name='看材料',exact=True).click()
    restored_top = materials.evaluate('el => el.scrollTop')
    assert restored_top == reading_top, f'expected material position {reading_top}, got {restored_top}'
    print('PASS fullscreen question toggle preserves the exact material reading position')
    materials.evaluate('el => el.scrollTop = 0')
    toggle_scratch.click()
    scratch.wait_for(state='hidden')
    assert material_canvas.evaluate('el => getComputedStyle(el).pointerEvents') == 'none'
    toggle_scratch.click()
    page.wait_for_function(pixel_has_ink, arg=scratch_surface)
    page.wait_for_function(pixel_has_ink, arg=material_surface)
    page.reload(wait_until='networkidle')
    page.get_by_text('乙卷：单篇特训',exact=True).click()
    page.get_by_role('button',name='全屏',exact=True).click()
    toggle_scratch.click()
    canvas.wait_for()
    assert not page.evaluate(pixel_has_ink, scratch_surface), 'ink belongs to the original paper'
    assert not page.evaluate(pixel_has_ink, material_surface), 'annotations belong to the original paper'
    write_with_pen(canvas)
    wait_stored(1, scratch_surface, paper_key='shenlun.scratch.paper-b')
    page.get_by_role('button',name='试卷列表',exact=True).click()
    page.get_by_text('甲卷：多篇材料',exact=True).click()
    toggle_scratch.click()
    page.wait_for_function(pixel_has_ink, arg=scratch_surface)
    page.wait_for_function(pixel_has_ink, arg=material_surface)
    page.get_by_role('button',name='橡皮',exact=True).click()
    write_with_pen(material_canvas)
    assert not page.evaluate(pixel_has_ink, material_surface)
    assert page.evaluate(pixel_has_ink, scratch_surface)
    write_with_pen(canvas)
    wait_stored(2, kind='er')
    assert not page.evaluate(pixel_has_ink, scratch_surface)
    page.get_by_role('button',name='画笔',exact=True).click()
    write_with_pen(canvas)
    write_with_pen(material_canvas)
    wait_stored(7)
    clear = scratch.get_by_role('button',name='清空本卷笔记',exact=True)

    other = context.new_page()
    other.set_viewport_size({'width':1180,'height':820})
    other.goto(os.environ['SHENLUN_READING_TEST_URL'],wait_until='domcontentloaded')
    other.get_by_text('甲卷：多篇材料',exact=True).click()
    other.get_by_role('button',name='全屏',exact=True).click()
    other.get_by_role('button',name='草稿纸',exact=True).click()
    other.wait_for_function(pixel_has_ink, arg=scratch_surface)
    other.wait_for_function(pixel_has_ink, arg=material_surface)
    page.bring_to_front()
    dialogs = []
    def dismiss_unexpected_dialog(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss()
    page.once('dialog', dismiss_unexpected_dialog)
    clear.click()
    expect(clear).to_be_enabled()
    assert not dialogs, dialogs
    for surface in (scratch_surface, material_surface):
        assert not page.evaluate(pixel_has_ink, surface)
        other.wait_for_function(f'(surface) => !({pixel_has_ink})(surface)', arg=surface)
    wait_stored(0)
    wait_stored(1, scratch_surface, paper_key='shenlun.scratch.paper-b')
    other.close()

    # Simulate a stale legacy copy surviving the deletion and prove it cannot resurrect.
    page.evaluate('([key,stroke]) => window.seedLegacyScratch(key,[stroke])', [key,legacy])
    page.reload(wait_until='domcontentloaded')
    page.get_by_text('甲卷：多篇材料',exact=True).click()
    page.get_by_role('button',name='全屏',exact=True).click()
    toggle_scratch.click()
    canvas.wait_for()
    wait_stored(0)
    assert not page.evaluate(pixel_has_ink, scratch_surface)
    assert not page.evaluate(pixel_has_ink, material_surface)
    print('PASS legacy ink migration, quota failure recovery, clear without a dialog, cross-tab update and other-paper isolation')
    page.set_viewport_size({'width':390,'height':844})
    assert canvas.bounding_box()['height'] > 100
    assert material.bounding_box()['y'] < scratch.bounding_box()['y']
    assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
    page.get_by_role('button',name='退出全屏',exact=True).click()
    assert not scratch.is_visible()
    print('PASS fullscreen material annotations, two-finger scrolling, scratch pad, independent erasing and per-paper restore')

    page.set_viewport_size({'width':1920,'height':1080})
    page.get_by_role('button',name='试卷列表',exact=True).click()
    page.get_by_role('button',name='材料阅读',exact=True).click()
    page.get_by_text('甲卷第一篇：修复村道。',exact=True).wait_for()
    notes_toggle = page.get_by_role('button',name='文字草稿',exact=True)
    notes_aside = page.get_by_role('complementary',name='文字草稿',exact=True)
    assert not notes_aside.is_visible()
    notes_toggle.click()
    notes_box = notes_aside.get_by_label('文字草稿输入框',exact=True)
    notes_box.wait_for()
    material_box = page.locator('[data-material-id="M1"]').bounding_box()
    initial_rect = notes_aside.bounding_box()
    assert initial_rect['x'] >= material_box['x'] + material_box['width'], 'floater opens beside the material'
    assert initial_rect['x'] - (material_box['x'] + material_box['width']) < 120, 'floater stays close to the material on wide screens'

    # Drag header to move and bottom-right corner to resize, then verify persistence across toggle.
    handle_rect = notes_aside.locator('[data-notes-drag-handle]').bounding_box()
    page.mouse.move(handle_rect['x'] + 40, handle_rect['y'] + handle_rect['height'] / 2)
    page.mouse.down()
    page.mouse.move(handle_rect['x'] - 60, handle_rect['y'] + handle_rect['height'] / 2 + 50, steps=5)
    page.mouse.up()
    moved_rect = notes_aside.bounding_box()
    assert moved_rect['x'] < initial_rect['x'] - 50 and moved_rect['y'] > initial_rect['y'] + 20

    resize_rect = notes_aside.locator('[data-notes-resize-handle]').bounding_box()
    page.mouse.move(resize_rect['x'] + resize_rect['width'] / 2, resize_rect['y'] + resize_rect['height'] / 2)
    page.mouse.down()
    page.mouse.move(resize_rect['x'] + resize_rect['width'] / 2 + 80, resize_rect['y'] + resize_rect['height'] / 2 + 60, steps=5)
    page.mouse.up()
    resized_rect = notes_aside.bounding_box()
    assert resized_rect['width'] > moved_rect['width'] + 50 and resized_rect['height'] > moved_rect['height'] + 40

    sample_note = '1.修复村道；\n2.建设冷链。'
    notes_box.fill(sample_note)
    notes_aside.get_by_text('共 14 字',exact=True).wait_for()
    page.get_by_role('button',name='材料2',exact=True).click()
    assert notes_box.input_value() == sample_note
    notes_aside.get_by_role('button',name='清空文字草稿',exact=True).click()
    assert notes_box.input_value() == ''
    notes_aside.get_by_role('button',name='撤销清空',exact=True).click()
    assert notes_box.input_value() == sample_note
    notes_toggle.click()
    notes_aside.wait_for(state='hidden')
    notes_toggle.click()
    notes_box.wait_for()
    reopened_rect = notes_aside.bounding_box()
    assert abs(reopened_rect['x'] - resized_rect['x']) <= 2 and abs(reopened_rect['width'] - resized_rect['width']) <= 2

    page.get_by_label('阅读试卷',exact=True).select_option('paper-b')
    page.get_by_text('乙卷唯一材料：发展特色产业。',exact=True).wait_for()
    assert notes_box.input_value() == '', 'text notes must be isolated per paper'
    notes_box.fill('乙卷草稿')
    page.get_by_label('阅读试卷',exact=True).select_option('paper-a')
    page.get_by_text('甲卷第一篇：修复村道。',exact=True).wait_for()
    assert notes_box.input_value() == sample_note

    page.get_by_role('button',name='进入答题',exact=True).click()
    page.get_by_role('button',name='全屏',exact=True).click()
    assert not notes_aside.is_visible()
    notes_toggle.click()
    fs_notes_box = notes_aside.get_by_label('文字草稿输入框',exact=True)
    fs_notes_box.wait_for()
    assert fs_notes_box.input_value() == sample_note
    assert not scratch.is_visible(), 'text notes floater must stay independent of scratch pad'
    toggle_scratch.click()
    scratch.wait_for()
    assert notes_aside.is_visible(), 'opening scratch pad must not hide text notes floater'
    toggle_scratch.click()
    scratch.wait_for(state='hidden')
    assert notes_aside.is_visible()
    q_toggle = page.get_by_role('button',name='题目',exact=True)
    q_floater = page.get_by_role('complementary',name='题目浮窗',exact=True)
    assert not q_floater.is_visible()
    q_toggle.click()
    q_floater.wait_for()
    q_floater.get_by_text(question['prompt'],exact=True).wait_for()
    assert page.get_by_role('region',name='答题材料',exact=True).is_visible()
    assert notes_aside.is_visible()
    fs_mat_box = page.locator('[data-material-id="M1"]').bounding_box()
    q_rect = q_floater.bounding_box()
    assert q_rect['x'] + q_rect['width'] <= fs_mat_box['x'] + 2, 'question floater opens to the left of the material'
    assert fs_mat_box['x'] - (q_rect['x'] + q_rect['width']) < 120, 'question floater stays close to the material'
    q_handle = q_floater.locator('[data-question-drag-handle]').bounding_box()
    page.mouse.move(q_handle['x'] + 40, q_handle['y'] + q_handle['height'] / 2)
    page.mouse.down()
    page.mouse.move(q_handle['x'] + 80, q_handle['y'] + q_handle['height'] / 2 + 40, steps=5)
    page.mouse.up()
    q_moved = q_floater.bounding_box()
    assert q_moved['x'] > q_rect['x'] + 20 and q_moved['y'] > q_rect['y'] + 20
    q_resize = q_floater.locator('[data-question-resize-handle]').bounding_box()
    page.mouse.move(q_resize['x'] + q_resize['width'] / 2, q_resize['y'] + q_resize['height'] / 2)
    page.mouse.down()
    page.mouse.move(q_resize['x'] + q_resize['width'] / 2 + 60, q_resize['y'] + q_resize['height'] / 2 + 50, steps=5)
    page.mouse.up()
    q_resized = q_floater.bounding_box()
    assert q_resized['width'] > q_moved['width'] + 40 and q_resized['height'] > q_moved['height'] + 30
    page.get_by_role('button',name='2. 提出对策',exact=False).click()
    q_floater.locator('[data-question-drag-handle]').get_by_text('第 2 题 · 提出对策',exact=True).wait_for()
    q_toggle.click()
    q_floater.wait_for(state='hidden')
    q_toggle.click()
    q_floater.wait_for()
    q_reopened = q_floater.bounding_box()
    assert abs(q_reopened['x'] - q_resized['x']) <= 2 and abs(q_reopened['width'] - q_resized['width']) <= 2
    q_floater.get_by_role('button',name='收起题目',exact=True).click()
    q_floater.wait_for(state='hidden')
    notes_toggle.click()
    notes_aside.wait_for(state='hidden')
    page.get_by_role('button',name='退出全屏',exact=True).click()
    print('PASS draggable resizable text notes & left question floaters, toggle show/hide, persistence and independence from scratch pad')

    page.get_by_role('button',name='试卷列表',exact=True).click()
    flags['fail_list'] = True
    page.get_by_role('button',name='材料阅读',exact=True).click()
    page.get_by_role('alert').get_by_text('读取失败',exact=True).wait_for()
    page.get_by_role('button',name='试卷列表',exact=True).click()
    flags['fail_list'] = False
    flags['empty_list'] = True
    page.get_by_role('button',name='材料阅读',exact=True).click()
    page.get_by_text('还没有可阅读的试卷，请先添加试卷。',exact=True).wait_for()
    assert all(method == 'GET' for method,_ in requests)
    assert not errors, errors
    print('PASS API error, empty library and no data mutations')
    browser.close()
`], { cwd: root, env: { ...process.env, SHENLUN_READING_TEST_URL: testUrl }, stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  assert.equal(code, 0, 'Shenlun material reading browser checks failed');
} finally {
  await server.close();
}
