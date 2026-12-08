"""Exercise the shipped project tools over the Coil task and workspace-file APIs."""
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from extension_worker_test import ROOT, Worker


class ProjectTools(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.worker = Worker(self.root, 'lab', ['workspace.read', 'workspace.write', 'tasks.run', 'panels'])
        self.addCleanup(self.worker.close)

    def invoke(self, command, arg):
        reply = self.worker.invoke('project.' + command, arg)
        self.assertTrue(reply['ok'], reply.get('error'))
        return reply

    def updated(self, reply, panel):
        return next(effect['value'] for effect in reply['effects']
                    if effect['op'] == 'panel-update' and effect['id'] == 'project-' + panel)

    def finish(self, tool):
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            reply = self.invoke('poll', tool)
            if reply['result']['done']:
                return reply
            time.sleep(.015)
        self.fail('Worker task did not finish')

    def test_benchmark(self):
        config = {'python':sys.executable,'runs':3,'warmup':1,'cases':{'shell':['/bin/sh','-c','cat data'],'other':['/bin/echo','different']}}
        (self.root/'data').write_text('project input')
        path = self.root/'lith.bench.json'
        path.write_text(json.dumps(config))
        self.invoke('start', {'tool':'bench'})
        values=self.finish('bench')['effects'][0]['value']
        self.assertEqual(values[0]['output'],'project input')
        self.assertEqual(len(values[0]['milliseconds']),3)
        self.assertNotEqual(values[0]['hashes'],values[1]['hashes'])
        config['cases']={'long':['/bin/sleep','30']}
        path.write_text(json.dumps(config))
        self.invoke('start', {'tool':'bench'})
        self.invoke('cancel','bench')
        self.assertEqual(self.finish('bench')['result']['error'],'Cancelled')

    def test_reference_routes_recompose_at_stable_heights(self):
        project = ROOT/'examples/specific'
        if not (project/'.venv/bin/python').exists():
            self.skipTest('Install Flask in the example virtual environment')
        self.worker.root = str(project)
        def select(path):
            picked = self.invoke('pick', {'method':'GET','path':path})['effects'][0]['value']['pick']
            self.invoke('start', {'tool':'flask','request':picked})
            reply = self.finish('flask')
            result = self.updated(reply, 'response')
            self.assertEqual(result['status'], '200 OK')
            return result, reply['effects']
        _, collection = select('/collection')
        response_index = next(i for i, e in enumerate(collection)
                              if e['op'] == 'panel-update' and e['id'] == 'project-response')
        source_updates = [e for e in collection[:response_index]
                          if e['op'] == 'panel-update' and e['value'].get('scoped')]
        self.assertTrue(source_updates)
        for effect in source_updates:
            path = effect['value']['files'][0]['path']
            self.assertTrue(effect['value']['sources'][path]['revision'])
        self.assertIn('project-template-2', [e['id'] for e in collection if e['op']=='html'])
        result, query = select('/api/query')
        self.assertEqual(len(json.loads(result['body'])['rows']), 5)
        self.assertEqual({e['id'] for e in query if e['op']=='panel-hide'},
                         {'project-template','project-base','project-template-2'})
        def handler_height(effects):
            return next(e['bounds']['height'] for e in effects
                        if e['op'] == 'html' and e['id'] == 'project-handler')
        self.assertEqual(handler_height(collection), handler_height(query))
        _, route_index = select('/api/routes')
        bounds = [e['bounds'] for e in route_index if e['op'] == 'html' and e['id'] not in ('project-response','project-request')]
        self.assertEqual(len(bounds), 3)
        for previous, current in zip(bounds, bounds[1:]):
            self.assertEqual(current['y'], previous['y'] + previous['height'] + 16)
        _, restored = select('/families')
        self.assertIn('project-source-1',[e['id'] for e in restored if e['op']=='html'])

    def test_measured_scene_publishes_geometry_and_source_together(self):
        project = ROOT/'examples/specific'
        if not (project/'.venv/bin/python').exists():
            self.skipTest('Install Flask in the example virtual environment')
        self.worker.root = str(project)
        self.invoke('start', {'tool':'flask', 'request':{'path':'/families'}})
        for _ in range(150):
            staged = self.invoke('poll', {'tool':'flask'})
            if staged['result']['done']:
                break
            time.sleep(.02)
        self.assertEqual(staged['effects'], [])
        result = staged['result']
        self.assertIn('def families()', next(p['text'] for p in result['measure'] if p['id'] == 'handler'))
        heights = {p['id']: 120 + i * 40 for i, p in enumerate(result['measure'])}
        presented = self.invoke('present', {'ticket':result['ticket'], 'heights':heights})
        panes = [e for e in presented['effects'] if e['op'] == 'html' and e['id'] not in ('project-response','project-request')]
        self.assertEqual([e['bounds']['height'] for e in panes], list(heights.values()))
        for previous, current in zip(panes, panes[1:]):
            self.assertEqual(current['bounds']['y'], previous['bounds']['y'] + previous['bounds']['height'] + 16)
        right = max(e['bounds']['x'] + e['bounds']['width'] for e in panes)
        for effect in presented['effects']:
            if effect['op'] == 'html' and effect['id'] in ('project-response','project-request'):
                self.assertGreater(effect['bounds']['x'], right)
        self.assertEqual(self.updated(presented, 'response')['status'], '200 OK')

    def test_every_example_route_resolves_to_a_useful_preview(self):
        project = ROOT/'examples/specific'
        if not (project/'.venv/bin/python').exists():
            self.skipTest('Install Flask in the example virtual environment')
        self.worker.root = str(project)
        self.invoke('start', {'tool':'flask'})
        rules = self.updated(self.finish('flask'), 'routes')['routes']
        expected = {
            '/collection': 'Specimens',
            '/families': 'Rock families',
            '/api/query': 'SELECT',
            '/api/routes': 'layers',
            '/lab/routes': 'Route desk',
            '/lab/query': 'Granite',
            '/lab/benchmark': 'Median time per call',
            '/static/style.css': 'body',
        }
        visited = set()
        for rule in rules:
            examples = rule.get('examples') or [{}]
            for example in examples:
                picked = self.updated(self.invoke('pick', {
                    'method': 'GET', 'path': rule['path'], 'exampleIndex': example.get('index', 0),
                }), 'request')['pick']
                with self.subTest(path=picked['path']):
                    self.assertNotIn('<', picked['path'])
                    self.invoke('start', {'tool':'flask','request':picked})
                    response = self.updated(self.finish('flask'), 'response')
                    self.assertEqual(response['status'], '200 OK')
                    self.assertIn(expected[picked['path']], response['body'])
                    visited.add(picked['path'])
        self.assertEqual(visited, set(expected))

    def test_flask_factory_and_source_edit(self):
        python = ROOT/'examples/specific/.venv/bin/python'
        if not python.exists():
            self.skipTest('Install Flask in examples/specific/.venv to run the Flask integration')
        (self.root/'lith.flask.json').write_text(json.dumps({'python':str(python),'app':'siteapp:create_app'}))
        (self.root/'siteapp.py').write_text(
            'from flask import Flask, request, render_template\ndef create_app():\n'
            '    app=Flask(__name__)\n    @app.post("/hello/<name>")\n    def greet(name):\n'
            '        return render_template("hello.html", name=name, suffix=request.json["suffix"])\n    return app\n')
        (self.root/'templates').mkdir()
        (self.root/'templates/hello.html').write_text('Hi {{name}}{{suffix}}')
        spec={'method':'POST','path':'/hello/Lith','json':{'suffix':'!'}}
        def send():
            self.invoke('start',{'tool':'flask','request':spec})
            reply=self.finish('flask')
            self.assertNotIn('error',reply['result'])
            return self.updated(reply, 'response')
        result=send()
        self.assertEqual(result['body'],'Hi Lith!')
        template = self.invoke('sourceSnapshot', 'template')['result']
        self.assertIn('templates/hello.html', [f['path'] for f in template['files']])
        self.assertEqual(template['sources']['templates/hello.html']['text'], 'Hi {{name}}{{suffix}}')
        f=self.invoke('file','templates/hello.html')['result']
        self.invoke('save',{'path':'templates/hello.html','revision':f['revision'],'text':'Yo {{name}}{{suffix}}'})
        self.assertEqual(send()['body'],'Yo Lith!')
        last = self.invoke('snapshot', 'flask')['result']
        self.invoke('start', {'tool':'flask', 'request':None})
        discovery = self.finish('flask')
        self.assertTrue(self.updated(discovery, 'routes')['routes'])
        self.assertEqual(self.invoke('snapshot', 'flask')['result'], last)
        self.invoke('start', {'tool':'flask','request':spec})
        self.invoke('pick', {'method':'GET','path':'/new-route','run':True})
        superseded = self.finish('flask')
        self.assertEqual(superseded['effects'], [])
        self.assertEqual(self.invoke('snapshot', 'flask')['result'], last)

    def test_dynamic_flask_handler(self):
        python = ROOT/'examples/specific/.venv/bin/python'
        if not python.exists():
            self.skipTest('Install Flask in examples/specific/.venv to run the Flask integration')
        (self.root/'lith.flask.json').write_text(json.dumps({'python':str(python),'app':'siteapp:app'}))
        (self.root/'siteapp.py').write_text(
            'from flask import Flask\napp = Flask(__name__)\n'
            'exec("def view(): return \'Generated\'")\napp.add_url_rule("/", view_func=view)\n')
        self.invoke('start', {'tool':'flask','request':{'path':'/'}})
        self.assertEqual(self.updated(self.finish('flask'), 'response')['body'], 'Generated')

if __name__=='__main__': unittest.main()
