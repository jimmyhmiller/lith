import ast
import inspect
import json
import sqlite3
from pathlib import Path
from flask import Flask, abort, jsonify, render_template, request
from jinja2 import meta
from werkzeug.serving import make_server
import catalog
import routes

ROOT = Path(__file__).resolve().parent
app = Flask(__name__)
app.config['TEMPLATES_AUTO_RELOAD'] = True
app.register_blueprint(routes.guide)

@app.get('/lab/<mode>')
def lab(mode):
    if mode == 'routes':
        return render_template('lab.html', mode=mode, title='Route desk', routes=route_index().get_json())
    if mode == 'query':
        sql = 'SELECT name, quantity FROM specimens WHERE family = ? ORDER BY quantity'
        with sqlite3.connect(':memory:') as db:
            seed_specimens(db)
            rows = db.execute(sql, ('Igneous',)).fetchall()
            return render_template('lab.html', mode=mode, title='Query lens', sql=sql, rows=rows)
    if mode == 'benchmark':
        from timeit import repeat
        from statistics import median

        items = [i % 17 for i in range(4096)]
        def baseline():
            return len(list(filter(lambda n: n > 8, items)))
        def candidate():
            hits = 0
            for n in items:
                if n > 8:
                    hits += 1
            return hits
        cases = [('Baseline', baseline), ('Candidate', candidate)]
        rows = [(name, median(repeat(run, number=30, repeat=5)) * 1e6 / 30, run())
                for name, run in cases]
        return render_template('lab.html', mode=mode, title='Benchmark bench', rows=rows)
    abort(404)

@app.get('/api/routes')
def route_index():
    result = []
    for rule in app.url_map.iter_rules():
        if not rule.endpoint.startswith('guide.'): continue
        fn = app.view_functions[rule.endpoint]
        source = inspect.getsource(fn)
        layers = [{'layer':'Route','file':'routes.py','source':source}]
        visited = set()
        def template(name):
            if name in visited: return
            visited.add(name)
            text = (ROOT/'templates'/name).read_text()
            layers.append(dict(layer='Template',file='templates/'+name,source=text))
            for dep in meta.find_referenced_templates(app.jinja_env.parse(text)):
                if dep: template(dep)
        def models(fn):
            if fn.__name__ in visited:return
            visited.add(fn.__name__)
            text=inspect.getsource(fn)
            layers.append(dict(layer='Model',file='catalog.py · '+fn.__name__,source=text))
            for call in ast.walk(ast.parse(text)):
                if isinstance(call,ast.Call) and isinstance(call.func,ast.Name):
                    child=getattr(catalog,call.func.id,None)
                    if inspect.isfunction(child):models(child)
        for call in ast.walk(ast.parse(source)):
            if isinstance(call,ast.Call) and isinstance(call.func,ast.Name):
                child=getattr(catalog,call.func.id,None)
                if inspect.isfunction(child):models(child)
                if call.func.id=='render_template':template(call.args[0].value)
        result.append(dict(path=rule.rule,layers=layers))
    return jsonify(result)

def seed_specimens(db):
    db.execute('CREATE TABLE specimens(name TEXT, family TEXT, quantity INTEGER)')
    db.executemany('INSERT INTO specimens VALUES(?,?,?)',catalog.specimens())

@app.get('/api/query')
def query():
    try:
        spec=json.loads(request.args['q'])
        fields=spec['select']; order=spec.get('order','name'); family=spec.get('family','')
        allowed=('name','family','quantity')
        if not isinstance(fields,list) or not fields or not all(f in allowed for f in fields) or order not in allowed or not isinstance(family,str):raise ValueError('Choose name, family or quantity for select and order.')
        sql='SELECT '+', '.join(fields)+' FROM specimens'
        args=[]
        if family:sql+=' WHERE family = ?';args.append(family)
        sql+=' ORDER BY '+order
        with sqlite3.connect(':memory:') as db:
            seed_specimens(db)
            rows=db.execute(sql,args).fetchall()
        return jsonify(sql=sql,parameters=args,rows=rows,columns=fields)
    except (ValueError,KeyError,TypeError) as e:return jsonify(error=str(e)),400

if __name__=='__main__':
    import sys
    server=make_server('127.0.0.1',0,app,threaded=True)
    Path(sys.argv[1]).write_text(str(server.server_port))
    server.serve_forever()
