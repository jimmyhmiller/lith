"""Exercise independent canvas pane creation and live updates without opening Lith."""
from pathlib import Path
import unittest
from extension_worker_test import Worker, ROOT

class LabTest(unittest.TestCase):
    def setUp(self):
        self.worker = Worker('/workspace', 'lab', ('panels',))
        self.addCleanup(lambda: self.worker.close())

    def invoke(self, name, value=None):
        reply = self.worker.invoke(name, value)
        self.assertTrue(reply['ok'], reply.get('error'))
        return reply

    def test_open_layouts(self):
        for scene, count in [('route', 3), ('query', 5), ('bench', 3)]:
            panes = self.invoke(scene + '.open')['effects']
            self.assertEqual(len({p['id'] for p in panes}), count)
            for p in panes:
                self.assertEqual(p['op'], 'html')
                self.assertGreater(p['bounds']['height'], 0)
                self.assertTrue((ROOT/'build/extensions/lab'/p['path']).is_file())

    def test_live_updates_and_reopen(self):
        args = dict(scene='route', field='/collection.page', value='<p>{{title}}</p>')
        reply = self.invoke('part.edit', args)
        updates = {e['id']:e['value'] for e in reply['effects']}
        self.assertTrue(all(e['op']=='panel-update' for e in reply['effects']))
        self.assertIn('<p>Field collection</p>', updates['route-preview'])
        self.worker.close()
        self.worker = Worker('/workspace', 'lab', ('panels',), reply['state'])
        self.assertEqual(self.invoke('part.read', dict(scene='route', key='preview'))['result'],updates['route-preview'])
        self.worker.root='/different'
        self.assertIn('<h1>', self.invoke('part.read', dict(scene='route', key='preview'))['result'])

    def test_query_and_timing_results(self):
        result = self.invoke('part.read',dict(scene='query',key='rows'))['result']
        self.assertEqual([r['name'] for r in result], ['Basalt','Granite'])
        effects = self.invoke('part.edit',dict(scene='bench',field='candidate',value='return -1'))['effects']
        versions = next(e for e in effects if e['id']=='bench-times')['value']
        self.assertNotEqual(versions[0]['samples'][0]['result'], versions[1]['samples'][0]['result'])

if __name__=='__main__': unittest.main()
