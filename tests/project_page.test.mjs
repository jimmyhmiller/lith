import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Window} from 'happy-dom';
import {EditorView} from '@codemirror/view';

function panel(t, key, command, id, initial) {
  const window = new Window();
  window.document.write('<body data-key="' + key + '"><main></main><output></output></body>');
  window.lithCanvasPaneId = id;
  window.lithInitialPanelUpdate = initial;
  window.lithPanel = {command};
  window.eval(readFileSync('build/extensions/lab/project.js', 'utf8'));
  t.after(async () => {
    const editor = window.document.querySelector('.cm-editor');
    if (editor) EditorView.findFromDOM(editor).destroy();
    await window.happyDOM.close();
  });
  return {
    document: window.document,
    update(detail) {
      window.dispatchEvent(new window.CustomEvent('lith-panel-update', {detail}));
    }
  };
}

async function waitFor(condition) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('Panel did not reach the expected state');
}

test('a HEAD-only route retains its method when selected', async t => {
  const picks = [];
  const {document} = panel(t, 'routes', async (command, arg) => {
    if (command === 'project.snapshot') return {routes: [{path: '/head', methods: ['HEAD']}]};
    assert.equal(command, 'project.pick');
    picks.push(arg);
  });
  await waitFor(() => document.querySelector('button'));
  const button = document.querySelector('button');
  assert.match(button.textContent, /^HEAD\s+\/head$/);
  button.click();
  assert.equal(picks[0].method, 'HEAD');
});

test('a refreshed trace keeps the selected overflow file', async t => {
  const files = [
    {path: 'first.html', line: 1},
    {path: 'second.html', line: 1}
  ];
  const reads = [];
  const {document, update} = panel(t, 'template', async (command, arg) => {
    if (command === 'project.sourceSnapshot') return {files, scoped: true};
    if (command === 'project.measure') return;
    assert.equal(command, 'project.file');
    reads.push(arg);
    return {text: arg, revision: '1'};
  }, 'project-template-5');
  const text = () => document.querySelector('.cm-content')?.textContent;
  await waitFor(() => text() === 'first.html');
  const select = document.querySelector('select');
  select.selectedIndex = 1;
  select.onchange();
  await waitFor(() => text() === 'second.html');
  update({files, scoped: true});
  await waitFor(() => reads.length === 3);
  assert.equal(reads.at(-1), 'second.html');
  assert.equal(select.value, 'second.html#1');
});

test('saving traced source leaves a draft request intact', async t => {
  const starts = [];
  const previous = {path: '/previous', method: 'GET'};
  const {document, update} = panel(t, 'request', async (command, arg) => {
    if (command === 'project.boot') return {
      config: {path: 'lith.flask.json', revision: '1', text: '{}'},
      last: {request: previous}
    };
    if (command === 'project.start') { starts.push(structuredClone(arg.request)); return; }
    if (command === 'project.poll') return {done: true};
    assert.fail('Unexpected command: ' + command);
  });
  const path = () => document.querySelector('[aria-label="Request path"]');
  await waitFor(() => path()?.value === '/previous');
  path().value = '/draft';
  update({refresh: true, request: previous});
  assert.equal(path().value, '/draft');
  assert.deepEqual(starts, []);
  path().value = '/previous';
  update({refresh: true, request: previous});
  await waitFor(() => document.querySelector('output').textContent === 'Finished');
  assert.deepEqual(starts, [previous]);
});

test('a stale trace opens current source with its current revision', async t => {
  const current = 'line one\nupdated source\n';
  const {document} = panel(t, 'handler', async command => {
    if (command === 'project.sourceSnapshot') {
      return {scoped: true, files: [{path: 'route.py', line: 2, end: 2, snippet: 'old source\n'}]};
    }
    assert.equal(command, 'project.file');
    return {text: current, revision: 'edited'};
  });
  await waitFor(() => document.querySelector('.cm-editor'));
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
  assert.equal(view.state.doc.toString(), current);
  assert.match(document.querySelector('output').textContent, /Showing the current file/);
});

test('a quick initial request loads the configured route without showing Cancel', async t => {
  let finish;
  const result = new Promise(resolve => { finish = resolve; });
  const request = {method: 'GET', path: '/collection'};
  const {document} = panel(t, 'request', async (command, arg) => {
    if (command === 'project.boot') return {
      config: {path: 'lith.flask.json', revision: '1', text: JSON.stringify({initialRequest: request})}
    };
    if (command === 'project.start') {
      assert.deepEqual(structuredClone(arg.request), request);
      return;
    }
    if (command === 'project.poll') return result;
    assert.fail('Unexpected command: ' + command);
  });
  await waitFor(() => document.querySelector('output').textContent === 'Running…');
  assert.equal(document.querySelector('.cancel').disabled, true);
  finish({done: true});
  await waitFor(() => document.querySelector('output').textContent === 'Finished');
  assert.equal(document.querySelector('.cancel').disabled, true);
});

test('rapid route picks run only the latest queued route', async t => {
  const starts = [];
  const polls = [];
  const {document, update} = panel(t, 'request', async (command, arg) => {
    if (command === 'project.boot') return {
      config: {path: 'lith.flask.json', revision: '1', text: '{}'},
      last: {request: {method: 'GET', path: '/'}}
    };
    if (command === 'project.start') { starts.push(arg.request.path); return; }
    if (command === 'project.poll') return new Promise(resolve => polls.push(resolve));
    assert.fail('Unexpected command: ' + command);
  });
  const pick = path => update({autoRun: true, pick: {method: 'GET', path}});
  await waitFor(() => document.querySelector('[aria-label="Request path"]')?.value === '/');
  pick('/first');
  await waitFor(() => polls.length === 1);
  pick('/skipped');
  pick('/latest');
  polls[0]({done: true});
  await waitFor(() => polls.length === 2);
  assert.deepEqual(starts, ['/first', '/latest']);
  polls[1]({done: true});
  await waitFor(() => document.querySelector('output').textContent === 'Finished');
});

test('an HTML preview stays attached when it becomes visible', async t => {
  const {document} = panel(t, 'response', async command => {
    assert.equal(command, 'project.snapshot');
    return {status: '200 OK', mime: 'text/html', headers: [], body: '<h1>Preview</h1>'};
  });
  await waitFor(() => document.querySelector('iframe'));
  const main = document.querySelector('main');
  const preview = document.querySelector('.response-content');
  const observer = new document.defaultView.MutationObserver(() => {});
  observer.observe(main, {childList: true});
  document.querySelector('iframe').dispatchEvent(new document.defaultView.Event('load'));
  assert.equal(preview.classList.contains('response-pending'), false);
  assert.equal(observer.takeRecords().some(record => [...record.removedNodes].includes(preview)), false);
  observer.disconnect();
});

test('an incoming source snapshot renders without a file request', async t => {
  const snapshot = (text, revision) => ({
    files: [{path: 'routes.py', line: 1}],
    scoped: true,
    sources: {'routes.py': {text, revision}}
  });
  const calls = [];
  const {document, update} = panel(t, 'handler', async command => {
    calls.push(command);
  }, 'project-handler', snapshot('old route', '1'));
  const code = () => document.querySelector('.cm-content')?.textContent;
  await waitFor(() => code() === 'old route');
  update(snapshot('new route', '2'));
  assert.equal(code(), 'new route');
  assert.deepEqual(calls, []);
});
