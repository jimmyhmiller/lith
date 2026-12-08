import {lith, type InstalledTheme, type Json} from '../../sdk/src/index';

/** A live preview of every installed theme; choosing one applies it at once. */
const open = (reveal = true) =>
  lith.panels.html({id: 'switcher', title: 'Themes', path: 'themes.html', reveal,
                    bounds: {x: 40, y: 40, width: 760, height: 620}});

// The page draws its previews from these; the path stays on the native side.
const listing = (): Json =>
  lith.theme.available().map(({path: _path, ...theme}: InstalledTheme) => theme) as unknown as Json;

function step(by: number) {
  const themes = lith.theme.available();
  if (!themes.length) return;
  const at = themes.findIndex(t => t.current);
  lith.theme.select(themes[(at + by + themes.length) % themes.length].file);
}

lith.commands.register({id: 'themes.open', title: 'Themes: Open theme switcher', run: () => open()});
lith.commands.register({id: 'themes.next', title: 'Themes: Next theme', run: () => step(1)});
lith.commands.register({id: 'themes.previous', title: 'Themes: Previous theme', run: () => step(-1)});
lith.commands.register({id: 'themes.list', title: 'Themes: List', palette: false, run: listing});
lith.commands.register({id: 'themes.select', title: 'Themes: Select', palette: false, run(file) {
  if (typeof file !== 'string') throw Error('Expected a theme file name');
  lith.theme.select(file);
}});
