"""Opening Lith always ends with a Lith on screen. Runs real copies, in the background and with
data of their own. Needs a build: `coil build`. Pass --other PATH to also try it against an
older or otherwise different build of the app.

No terminal is started unless --terminals is given. Each test has a folder of its own, so macOS
takes the program behind its terminals for one it hasn't seen, and puts a question about it in
front of whatever the user is doing. Only give it when the user has said to."""
import argparse, json, os, shutil, signal, socket, stat, struct, subprocess, sys, tempfile, time, unittest, uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'build/debug/lith'
options = argparse.ArgumentParser()
options.add_argument('--other', type=Path)
options.add_argument('--terminals', action='store_true')
OPTIONS, REST = options.parse_known_args()

SHIM_DIR = Path(tempfile.mkdtemp(prefix='lith-shim-'))
SHIM = SHIM_DIR / 'background.dylib'


def setUpModule():
    subprocess.run(['clang', '-dynamiclib', '-fobjc-arc', '-framework', 'AppKit', '-o', SHIM, ROOT / 'tests/background.m'], check=True)


def tearDownModule():
    shutil.rmtree(SHIM_DIR)


def pane(**changes):
    return {'id': str(uuid.uuid4()).upper(), 'title': 'Page', 'target': 'about:blank', 'kind': 1, 'project': 0,
            'x': 0, 'y': 0, 'w': 680, 'h': 500} | changes


def layout(*panes):
    return {'version': 3, 'selected': 0, 'workspace': 0, 'showHidden': False, 'extensions': {},
            'workspaces': [{'id': 'W', 'name': 'Main', 'hidden': []}],
            'projects': [{'id': 'P', 'name': 'Home', 'directory': '/tmp', 'workspace': 'W'}], 'panes': list(panes)}


class Startup(unittest.TestCase):
    def setUp(self):
        # Short, because a control socket's path can be at most 103 bytes.
        self.data = Path(tempfile.mkdtemp(prefix='lith-', dir='/tmp'))
        self.running = []
        # Without a layout Lith opens a terminal.
        self.write('layout.json', layout(pane()))

    def tearDown(self):
        for p in self.running:
            if p.poll() is None:
                p.send_signal(signal.SIGCONT); p.kill()
            p.wait(); p.log.close()
        for path in (self.data / 's').glob('*.sock'):
            try:
                with socket.socket(socket.AF_UNIX) as s:
                    s.settimeout(2); s.connect(str(path)); s.sendall(struct.pack('!III', 0x4a494d31, 4, 0)); s.recv(1)
            except OSError: pass
        os.chmod(self.data, 0o700)
        shutil.rmtree(self.data, ignore_errors=True)

    def open(self, app=APP, **env):
        log = open(self.data.with_name(f'{self.data.name}-{len(self.running)}.log'), 'w+')
        self.addCleanup(os.unlink, log.name)
        p = subprocess.Popen([app], cwd=ROOT, stdout=log, stderr=log, env=os.environ | {
            'DYLD_INSERT_LIBRARIES': str(SHIM), 'LITH_DATA_DIR': str(self.data), 'LITH_SESSION_DIR': str(self.data / 's')} | env)
        p.log = log; self.running.append(p)
        return p

    def said(self, p):
        p.log.flush(); return Path(p.log.name).read_text()

    def ask(self, request):
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(5); s.connect(str(self.data / 'control/socket')); s.sendall(json.dumps(request).encode() + b'\n')
            got = b''
            while not got.endswith(b'\n'):
                piece = s.recv(65536)
                if not piece: raise OSError('closed')
                got += piece
            peer = struct.unpack('i', s.getsockopt(0, 2, 4))[0]
        return peer, json.loads(got)

    def panes(self, p, seconds=30):
        """The panes of P, once P is the Lith that answers."""
        end = time.time() + seconds
        while time.time() < end:
            if p.poll() is not None: self.fail(f'ended with {p.returncode}:\n{self.said(p)}')
            try:
                peer, reply = self.ask({'op': 'list'})
                if peer == p.pid: return reply['panes']
            except OSError: pass
            time.sleep(.05)
        self.fail(f'never opened:\n{self.said(p)}')

    def titles(self, panes):
        return [x['title'] for x in panes if x['title'] != 'Keyboard Shortcuts']

    def write(self, name, value):
        (self.data / name).write_text(value if isinstance(value, str) else json.dumps(value))

    def set_aside(self):
        return sorted(p.name.rsplit('-', 4)[0] for p in self.data.glob('*damaged*'))

    # ---- another Lith is running

    def test_the_same_build_comes_forward(self):
        first = self.open(); before = self.panes(first)
        second = self.open()
        self.assertEqual(second.wait(10), 0)
        self.assertIn('already open', self.said(second))
        self.assertIn(f'activate-other {first.pid}', self.said(second))
        self.assertEqual(self.said(first).count('BACKGROUND activate\n'), 2)
        self.assertEqual(self.panes(first), before)

    def test_one_with_no_windows_is_replaced(self):
        self.write('layout.json', layout(pane(title='Kept')))
        first = self.open(); self.panes(first)
        second = self.open(LITH_TEST_FORGOTTEN='1')
        self.assertEqual(self.titles(self.panes(second)), ['Kept'])
        self.assertEqual(first.wait(5), 0)

    def test_one_that_is_stuck_is_replaced(self):
        first = self.open(); self.panes(first); first.send_signal(signal.SIGSTOP)
        self.panes(self.open())
        self.assertEqual(first.wait(5), -signal.SIGKILL)

    @unittest.skipUnless(OPTIONS.terminals, 'needs --terminals')
    def test_terminals_outlive_a_stuck_one(self):
        self.write('layout.json', layout(pane(kind=0, title='Terminal', target='/tmp')))
        first = self.open(); ids = [x['id'] for x in self.panes(first)]
        service = subprocess.run(['pgrep', '-f', f'lith-session {self.data}/s/'], capture_output=True, text=True).stdout.split()
        self.assertEqual(len(service), 1, (self.data / 's/events.log').read_text())
        first.send_signal(signal.SIGSTOP)
        second = self.open()
        self.assertEqual([x['id'] for x in self.panes(second)], ids)
        self.assertEqual(first.wait(5), -signal.SIGKILL)
        self.assertEqual(subprocess.run(['pgrep', '-f', f'lith-session {self.data}/s/'], capture_output=True, text=True).stdout.split(), service)

    def test_one_that_crashed_leaves_nothing_in_the_way(self):
        first = self.open(); self.panes(first); first.kill(); first.wait()
        self.panes(self.open(), 8)

    def test_several_opened_at_once_are_one(self):
        all = [self.open() for _ in range(4)]
        end = time.time() + 30
        while sum(p.poll() is None for p in all) > 1 and time.time() < end: time.sleep(.1)
        left = [p for p in all if p.poll() is None]
        self.assertEqual(len(left), 1)
        self.panes(left[0])
        self.assertEqual({p.returncode for p in all if p is not left[0]}, {0})

    @unittest.skipUnless(OPTIONS.other, 'needs --other')
    def test_another_build_is_replaced(self):
        self.write('layout.json', layout(pane(title='Kept')))
        first = self.open(OPTIONS.other); self.panes(first)
        second = self.open()
        self.assertEqual(self.titles(self.panes(second)), ['Kept'])
        self.assertEqual(first.wait(5), 0)

    @unittest.skipUnless(OPTIONS.other, 'needs --other')
    def test_another_build_that_is_stuck_is_replaced(self):
        first = self.open(OPTIONS.other); self.panes(first); first.send_signal(signal.SIGSTOP)
        self.panes(self.open())
        self.assertEqual(first.wait(5), -signal.SIGKILL)

    # ---- the layout is damaged

    def test_a_damaged_layout_opens_the_one_before_it(self):
        for damage in ['{bad json', '', '[]', '"text"', '{"version":99}', layout(pane(w=-1))]:
            with self.subTest(damage):
                self.write('layout.json', damage); self.write('layout.previous.json', layout(pane(title='Before')))
                p = self.open()
                self.assertEqual(self.titles(self.panes(p)), ['Before'])
                self.assertEqual(self.set_aside(), ['layout.damaged'])
                kept = next(self.data.glob('layout.damaged-*'))
                self.assertEqual(kept.read_text(), damage if isinstance(damage, str) else json.dumps(damage))
                kept.unlink()
            p.kill(); p.wait()

    def test_what_is_whole_in_a_damaged_layout_is_kept(self):
        good = pane(title='Good')
        bad = layout(pane(title='Too small', w=1), good, pane(title='Same id', id=good['id']), 'not a pane', pane(title='Nowhere', project=7))
        bad['selected'] = 5; bad['workspaces'][0] |= {'hidden': ['gone'], 'active': 'gone'}
        self.write('layout.json', bad); self.write('layout.previous.json', '{bad json')
        self.assertEqual(self.titles(self.panes(self.open())), ['Good'])
        self.assertEqual(self.set_aside(), ['layout.damaged', 'layout.previous-damaged'])

    @unittest.skipUnless(OPTIONS.terminals, 'needs --terminals')
    def test_with_nothing_to_go_by_it_starts_afresh(self):
        self.write('layout.json', '{bad json'); self.write('layout.previous.json', '[1')
        self.panes(self.open())
        self.assertEqual(self.set_aside(), ['layout.damaged', 'layout.previous-damaged'])

    def test_a_layout_that_cannot_be_read(self):
        self.write('layout.json', layout(pane())); os.chmod(self.data / 'layout.json', 0)
        self.write('layout.previous.json', layout(pane(title='Before')))
        self.assertEqual(self.titles(self.panes(self.open())), ['Before'])

    # ---- the folder can't be written

    def test_a_folder_that_cannot_be_written_still_opens(self):
        self.write('layout.json', layout(pane())); os.chmod(self.data, stat.S_IRUSR | stat.S_IXUSR)
        p = self.open(); time.sleep(4)
        self.assertIsNone(p.poll(), self.said(p))


if __name__ == '__main__':
    unittest.main(argv=[sys.argv[0], *REST])
