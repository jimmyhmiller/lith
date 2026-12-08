"""Lith project runner. Runs in the workspace, with the selected interpreter."""
import contextlib
import inspect
import json
import os
from pathlib import Path
import sys

ROOT = Path.cwd().resolve()


def benchmarks(config):
    import hashlib
    import statistics
    import subprocess
    import tempfile
    import time

    runs = config.get('runs', 7)
    warmup = config.get('warmup', 1)
    if not (type(runs) is int and 1 <= runs <= 1000 and type(warmup) is int and 0 <= warmup <= 100):
        raise ValueError('Choose 1–1000 samples and 0–100 warmups.')
    cases = config['cases']
    if not isinstance(cases, dict) or not 1 <= len(cases) <= 64:
        raise ValueError('Provide 1–64 named benchmark cases.')
    results = []
    for name, argv in cases.items():
        if not isinstance(argv, list) or not argv or not all(isinstance(a, str) for a in argv):
            raise ValueError(f'{name}: expected an executable and arguments')
        samples = []
        hashes = set()
        with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
            for index in range(warmup + runs):
                for stream in (stdout, stderr):
                    stream.seek(0)
                    stream.truncate()
                start = time.perf_counter_ns()
                proc = subprocess.run(argv, stdout=stdout, stderr=stderr, timeout=config.get('timeoutSeconds', 120))
                elapsed = (time.perf_counter_ns() - start) / 1e6
                if proc.returncode:
                    stderr.seek(0)
                    raise RuntimeError(f'{name} exited {proc.returncode}: '+stderr.read(4096).decode(errors='replace'))
                if index >= warmup:
                    samples.append(elapsed)
                    stdout.seek(0)
                    digest = hashlib.sha256()
                    for block in iter(lambda: stdout.read(65536), b''):
                        digest.update(block)
                    if len(hashes) < 2:
                        hashes.add(digest.hexdigest())
            stdout.seek(0)
            results.append(dict(name=name, milliseconds=samples, median=statistics.median(samples),
                                output=stdout.read(2048).decode(errors='replace'), hashes=sorted(hashes)))
    return results


def flask_run(config, request_spec):
    from flask.cli import ScriptInfo
    from flask import request_started, request, template_rendered
    app = ScriptInfo(app_import_path=config.get('app') or None).load_app()
    rules = [dict(path=r.rule, endpoint=r.endpoint, methods=sorted(r.methods or []))
             for r in app.url_map.iter_rules() if not r.build_only]
    examples = config.get('examples', {})
    for rule in rules:
        configured = examples.get('GET ' + rule['path'])
        if isinstance(configured, list):
            rule['examples'] = [
                {'index': index, 'path': example['path']}
                for index, example in enumerate(configured)
                if isinstance(example, dict) and isinstance(example.get('path'), str)
            ]
        elif isinstance(configured, dict) and isinstance(configured.get('path'), str):
            rule['examples'] = [{'index': 0, 'path': configured['path']}]
    if request_spec is None:
        return dict(routes=rules)
    files = []
    def record(path, role, line=1, end=None, name=None):
        if not path:
            return
        path = Path(path).resolve()
        if path.is_relative_to(ROOT) and 'site-packages' not in path.parts:
            entry = dict(path=str(path.relative_to(ROOT)), role=role, line=line, end=end, name=name)
            if end:
                segment = ''.join(path.read_text(encoding='utf-8').splitlines(keepends=True)[line-1:end])
                entry['snippet'] = segment
            if not any(f['path'] == entry['path'] and f['line'] == line for f in files):
                files.append(entry)
    def handler(sender, **kwargs):
        if request.endpoint:
            fn = inspect.unwrap(app.view_functions[request.endpoint])
            if inspect.isfunction(fn):
                try:
                    lines, start = inspect.getsourcelines(fn)
                except (OSError, TypeError):
                    return
                record(inspect.getsourcefile(fn), 'handler', start, start+len(lines)-1, fn.__name__)
    def template(sender, template, **kwargs):
        record(template.filename, 'template')
    loader = app.jinja_env.loader
    if loader:
        original = loader.get_source
        def get_source(env, name):
            source, filename, fresh = original(env, name)
            record(filename, 'template')
            return source, filename, fresh
        loader.get_source = get_source
        if app.jinja_env.cache is not None:
            app.jinja_env.cache.clear()
    method = request_spec.get('method', 'GET')
    path = request_spec['path']
    if not path.startswith('/') or path.startswith('//'):
        raise ValueError('Use a local request path starting with /.')
    with request_started.connected_to(handler, app), template_rendered.connected_to(template, app):
        opts={k: request_spec[k] for k in ('headers','json','data','content_type','query_string') if k in request_spec}
        seen = set()
        def trace(frame, event, arg):
            if event != 'call':
                return
            filename = frame.f_code.co_filename
            code = frame.f_code
            if code in seen or code.co_name.startswith('<') or not filename.startswith(str(ROOT) + os.sep):
                return
            seen.add(code)
            if filename.endswith('.py') and len(files) < 128:
                try:
                    lines, start = inspect.getsourcelines(code)
                except (OSError, TypeError):
                    return
                record(filename, 'source', start, start+len(lines)-1, code.co_name)
        previous = sys.getprofile()
        sys.setprofile(trace)
        try:
            response=app.test_client().open(path,method=method,**opts)
        finally:
            sys.setprofile(previous)
    body=response.get_data()
    return dict(request=request_spec,routes=rules,files=files,status=response.status,headers=list(response.headers),
                mime=response.mimetype,body=body[:98304].decode(errors='replace'),truncated=len(body)>98304)


def workspace_loader():
    # Reload workspace source even for same-size edits in one second.
    # Installed dependencies can keep using their normal bytecode caches.
    import importlib.machinery as loaders
    class WorkspaceLoader(loaders.SourceFileLoader):
        def get_code(self, fullname):
            if Path(self.path).is_relative_to(ROOT) and 'site-packages' not in Path(self.path).parts:
                return self.source_to_code(self.get_data(self.path), self.path)
            return super().get_code(fullname)
    hook = loaders.FileFinder.path_hook(
        (loaders.ExtensionFileLoader, loaders.EXTENSION_SUFFIXES),
        (WorkspaceLoader, loaders.SOURCE_SUFFIXES),
        (loaders.SourcelessFileLoader, loaders.BYTECODE_SUFFIXES))
    sys.path_hooks.insert(0, hook)
    sys.path_importer_cache.clear()


def emit(result):
    payload = json.dumps(result, allow_nan=False, separators=(',', ':'))
    # Match the extension's bounded output buffer, including the frame delimiter.
    if len(payload) + len('\nLITH_RESULT \n') > 768 * 1024:
        payload = json.dumps({'runnerError': 'Result is too large to display. Reduce the number of cases or samples, or request a smaller Flask response.'})
    print('\nLITH_RESULT ' + payload, flush=True)


def serve(config):
    # Only load framework dependencies in the parent. Each child imports
    # the workspace afresh and exits after the request.
    import flask
    import traceback
    workspace_loader()
    for line in sys.stdin:
        pid = os.fork()
        if pid == 0:
            try:
                with contextlib.redirect_stdout(sys.stderr):
                    result = flask_run(config, json.loads(line))
                emit(result)
            except Exception:
                emit({'runnerError': traceback.format_exc()})
            finally:
                os._exit(0)
        _, status = os.waitpid(pid, 0)
        if status:
            emit({'runnerError': f'Flask request worker exited ({status})'})


def main():
    mode, config, request_spec = sys.argv[1:]
    config = json.loads(config)
    if mode == 'flask-serve':
        serve(config)
        return
    with contextlib.redirect_stdout(sys.stderr):
        if mode == 'bench':
            result = benchmarks(config)
        else:
            workspace_loader()
            result = flask_run(config, json.loads(request_spec))
    emit(result)


if __name__ == '__main__':
    main()
