from playwright.sync_api import sync_playwright
from pathlib import Path
import re, shutil
js=next(Path('htdocs').rglob('devices.js')).read_text()
ru=dict(re.findall('msgid "([^"]+)"\\nmsgstr "([^"]+)"',next(Path('po').rglob('*.po')).read_text()))
ru.update({'Save & Apply':'Сохранить и применить','Save':'Сохранить','Reset':'Сбросить'})
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=shutil.which('google-chrome'),args=['--no-sandbox'])
 for width,dark in [(1180,True),(390,False),(320,True),(1024,False),(768,False)]:
  p=b.new_page(viewport={'width':width,'height':750},locale='ru-RU')
  p.set_content('<style>body{margin:12px;font:14px Arial;background:'+('#202124;color:#edeff4' if dark else '#fff;color:#212939')+'}button{padding:9px}</style><main id="view"></main>')
  p.evaluate("""([src,ru])=>{
  String.prototype.format=function(...a){return this.replace(/%[ds]/g,()=>a.shift())};
  function E(t,o,c){const e=document.createElement(t);for(const [k,v] of Object.entries(o||{})){if(typeof v==='function') e.addEventListener(k,v);else if(v!=null)e.setAttribute(k,v)} for(const n of [c].flat()) if(n!==undefined)e.append(n);return e}
  let clients=['Office Desktop','HONOR-90',null].map((hostname,i)=>({hostname,mac:'02:00:00:00:00:0'+i,ip:'192.168.2.'+(110+i),online:i!==2,online_since:1798228800-i*3600,online_approx:!i,blocked:i===2,limit:i===1?2048:0,rx_bytes:14534567,tx_bytes:343278}));
  let v=new Function('view','E','_','dom','rpc','ui','poll','L',src)({extend:x=>x},E,x=>ru[x]||x,{content:(e,a)=>e.replaceChildren(...a)},{declare:()=>()=>Promise.resolve(clients)},{createHandlerFn:(v,k)=>()=>v[k]()},{add:()=>{}},{hasViewPermission:()=>true});
  document.querySelector('main').append(v.render([clients,{}]),v.addFooter())
  }""",[js,ru])
  print(width,p.evaluate('document.documentElement.scrollWidth'),p.evaluate("Array.from(document.querySelectorAll('#ltg *')).filter(x=>x.clientWidth&&x.scrollWidth>x.clientWidth+2).map(x=>x.tagName+x.className)"))
  assert p.evaluate("document.documentElement.scrollWidth") <= width
  assert p.locator('#ltg tbody tr').count() == 3
  cell=p.locator('#ltg tbody tr').last.locator('td').first.inner_text()
  assert 'null' not in cell and cell.count('192.168.2.112') == 1 and '02:00:00:00:00:02' in cell
  p.screenshot(path='ltg'+str(width)+'.png',full_page=True)
  for row in p.locator('#ltg tbody tr').all():
   apply=row.locator('.lan-guard-rate button.cbi-button-apply').bounding_box()
   block=row.locator('td:last-child button').bounding_box()
   assert apply and block
   assert (apply['x']+apply['width'] <= block['x'] or
           apply['y']+apply['height'] <= block['y']), (width,apply,block)
 b.close()
