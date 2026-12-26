import gi
import sys
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, GLib
w = Gtk.Window(title="Skydive fixture")
w.resize(580, 350)
w.move(45, 150)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
w.add(box)
buttons = []
for name in ['First document', 'Second document']:
    panel = Gtk.Frame(label=name)
    button = Gtk.Button(label='Save')
    button.connect('clicked', lambda *_: print("unexpected click", flush=True))
    panel.add(button)
    buttons.append(button)
    box.pack_start(panel, True, True, 0)
secret = Gtk.Entry()
secret.set_visibility(False)
secret.set_text('fixture-only-107')
box.pack_start(secret, True, True, 0)
def command(*args):
    action = sys.stdin.readline().strip()
    if not action:
        Gtk.main_quit()
        return False
    if action == 'move':
        w.move(640, 300)
    if action == 'restore':
        w.move(45, 150)
    if action == 'reorder':
        box.reorder_child(buttons[0].get_parent(), 1)
    if action == 'refresh':
        box.reorder_child(buttons[0].get_parent(), 0 if box.get_children()[1] == buttons[0].get_parent() else 1)
        w.queue_draw()
    if action == 'disable':
        buttons[0].set_sensitive(False)
    w.present()
    return True
w.show_all()
w.present()
GLib.io_add_watch(sys.stdin, GLib.IO_IN, command)
print("fixture ready", w.get_display().get_name(), flush=True)
Gtk.main()
