import os, sys, runpy, time, subprocess, threading, base64
assert os.getenv('RUNNER_ENVIRONMENT') == 'github-hosted'
assert os.environ['WAYLAND_DISPLAY'] == 'wayland-test'
portal = runpy.run_path('desktop/wayland-portal.py')
env = portal['probe_environment']()
print('Portal', {k: env[k] for k in ['screenCast','screenCastVersion','availableSourceTypes','pipewireCapture','missing']})
assert env['screenCast'] and env['pipewireCapture']
helper = portal['WaylandPortalHelper'](lambda p: None)
ready = threading.Event()

# The private parent Xvfb contains only nested KWin. Select its test monitor
# using the visible chooser. No RemoteDesktop or pointer device requested.
def choose():
    xenv = dict(os.environ, GDK_BACKEND='x11', QT_QPA_PLATFORM='xcb')
    for i in range(4):
        if ready.wait(4):
            return
        image = subprocess.check_output(['import','-window','root','png:-'],env=xenv)
        text = subprocess.check_output(['tesseract','stdin','stdout','--psm','11','tsv'],input=image,env=xenv).decode()
        words = [line.split('\t') for line in text.splitlines()[1:] if line.split('\t')[-1].strip()]
        print('Disposable chooser',[(w[-1],w[6],w[7]) for w in words][:38])
        if ready.is_set():
            return
        buttons = [w for w in words if w[-1].lower() in ['share','allow']]
        if 'Screen' not in text or 'Sharing' not in text:
            continue
        def click(x,y):
            subprocess.run(['xdotool','mousemove',str(x),str(y),'click','1'],env=xenv,check=True)
        # First output in the KDE 5 chooser. The second entry is a new virtual output.
        if i in [0,2]:
            click(505,333)
            time.sleep(.6)
        if not ready.is_set() and buttons:
            share=buttons[-1]
            click(int(share[6])+int(share[8])//2,int(share[7])+int(share[9])//2)
        elif i in [1,3] and not ready.is_set():
            click(825,724)
        if not ready.wait(2):
            subprocess.run(['xdotool','key','Return'],env=xenv,check=True)

threading.Thread(target=choose,daemon=True).start()
try:
    result=helper.authorize({'devices':0,'sourceTypes':1})
    ready.set()
    print('Granted devices',result['devices'],'streams',len(result['streams']),'capture',result['pipewireCaptureAvailable'])
    assert result['devices']==0 and len(result['streams'])==1
    frame=helper.capture({'timeoutMs':10000})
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
