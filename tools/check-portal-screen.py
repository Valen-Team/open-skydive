import os, sys, runpy, time, subprocess, threading, base64
assert os.getenv('RUNNER_ENVIRONMENT') == 'github-hosted'
assert os.environ['WAYLAND_DISPLAY'] == 'wayland-test'
portal = runpy.run_path('desktop/wayland-portal.py')
env = portal['probe_environment']()
print('Portal', {k: env[k] for k in ['screenCast','screenCastVersion','availableSourceTypes','pipewireCapture','missing']})
assert env['screenCast'] and env['pipewireCapture']
helper = portal['WaylandPortalHelper'](lambda p: None)
ready = threading.Event()

# The private parent Xvfb contains only nested GNOME Shell. Select its test monitor
# using the visible chooser. No RemoteDesktop or pointer device requested.
def choose():
    xenv = dict(os.environ, GDK_BACKEND='x11', QT_QPA_PLATFORM='xcb')
    for i in range(6):
        if ready.wait(4):
            return
        image = subprocess.check_output(['import','-window','root','png:-'],env=xenv)
        if i==0:
            subprocess.run([sys.executable,'-c', '''
import gi
gi.require_version('Atspi','2.0')
from gi.repository import Atspi
def examine(o,depth=0):
    if depth>14:return
    name=o.get_name()
    role=o.get_role_name()
    if name or role in ['push button','check box','list item']:
        ext=o.get_extents(Atspi.CoordType.SCREEN) if o.get_component_iface() else None
        print('Portal node',role,name[:46],(ext.x,ext.y,ext.width,ext.height) if ext else None)
    for j in range(min(18,o.get_child_count())):examine(o.get_child_at_index(j),depth+1)
root=Atspi.get_desktop(0)
for i in range(root.get_child_count()):
    obj=root.get_child_at_index(i)
    if 'portal' in obj.get_name().lower():examine(obj)
'''],timeout=12)
        image=subprocess.check_output(['convert','-','-resize','200%','-colorspace','gray','-normalize','png:-'],input=image,env=xenv)
        text = subprocess.check_output(['tesseract','stdin','stdout','--psm','11','tsv'],input=image,env=xenv).decode()
        words = [line.split('\t') for line in text.splitlines()[1:] if line.split('\t')[-1].strip()]
        print('Disposable chooser',[(w[-1],w[6],w[7]) for w in words][:38])
        if ready.is_set():
            return
        if 'Sharing' not in text and 'Portal' not in text and 'creen' not in text:
            continue
        def click(x,y):
            subprocess.run(['xdotool','mousemove',str(x),str(y),'click','1'],env=xenv,check=True)
        # The isolated nested session has exactly one screen and no user windows.
        buttons=[w for w in words if w[-1].lower() in ('share','allow','select') and int(w[7])>100]
        if 'creen' not in text and 'hare' not in text:
            continue
        if i%2==0:
            click(720,470)
        if not ready.wait(.6) and buttons:
            share=buttons[-1]
            click((int(share[6])+int(share[8])//2)//2,(int(share[7])+int(share[9])//2)//2)
        if not ready.wait(1.4):
            subprocess.run(['xdotool','key','Return'],env=xenv,check=True)

if sys.argv[1:]==['choose']:
    choose()
    sys.exit(0)

threading.Thread(target=choose,daemon=True).start()
try:
    result=helper.authorize({'devices':0,'sourceTypes':1})
    ready.set()
    print('Granted devices',result['devices'],'streams',len(result['streams']),'capture',result['pipewireCaptureAvailable'])
    assert result['devices']==0 and len(result['streams'])==1
    # Keep the dummy screen changing during PipeWire negotiation.
    def damage():
        for _ in range(16):
            time.sleep(.35)
            with open(os.environ['XDG_RUNTIME_DIR']+'/control','w') as f:
                f.write('refresh\n')
    threading.Thread(target=damage,daemon=True).start()
    try:
        frame=helper.capture({'timeoutMs':12000})
    except Exception:
        Gst=helper._Gst
        pipeline=helper._grabber._pipeline
        if pipeline:
            msg=pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR)
            if msg: print('Pipeline failure',msg.parse_error())
        raise
    w,h=frame['width'],frame['height']
    data=base64.b64decode(frame['dataBase64'])
    assert len(data)==4*w*h and len(set(data[::4]))>10
    print('Captured nonblank BGRA frame',w,h)
finally:
    ready.set()
    helper.close()
try:
    helper.capture({})
except portal['PortalError'] as error:
    assert error.code in ['closed','revoked']
    print('PASS post-close frame refused',error.code)
else:
    sys.exit('Frame received after closing session')
