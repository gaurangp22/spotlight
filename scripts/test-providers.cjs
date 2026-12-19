const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { outputText } = ts.transpileModule(fs.readFileSync('src/lib/providerPlaylists.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

async function verify() {
  const providers = {};
  let stopped = false;
  const song = { id: 'private-id', type: 'library-songs', attributes: { name: 'One', artistName: 'Singer', playParams: { catalogId: '42' } } };
  const kit = {
    authorize: async () => 'fixture',
    unauthorize: async () => { stopped = true; },
    api: { music: async (path, { offset }) => {
      assert.ok(path.startsWith('/v1/me/library/playlists'));
      if (!path.endsWith('/tracks')) return { data: { data: [{ id: 'p.1', attributes: { name: 'Collection' } }] } };
      return { data: offset ? { data: [song, { ...song, type: 'songs', id: '43' }] } :
        { data: [song, { ...song, attributes: { name: 'Private file' } }], next: '/next' } };
    } },
  };
  const api = async path => {
    if (path.endsWith('offset=0')) return { items: [{ id: 'a' }], nextOffset: 50 };
    assert.equal(path, '/spotify/playlists/P123?offset=50');
    return { items: [{ id: 'a' }, { id: 'b' }], nextOffset: null };
  };
  new Function('exports', 'require', 'window', 'process', outputText)(providers,
    name => name === 'react-native' ? { Platform: { OS: 'web' } } : { api },
    { MusicKit: { configure: async () => kit } }, { env: { EXPO_PUBLIC_MUSICKIT_TOKEN: 'fixture' } });
  await providers.connectApple();
  const page = await providers.playlists('Apple Music', 0);
  assert.equal(page.items[0].name, 'Collection');
  const rows = await providers.tracks('Apple Music', page.items[0].id, 5);
  assert.deepEqual(rows.map(i => i.id), ['song-42', 'song-43']);
  assert.ok(!JSON.stringify(rows).includes('private-id'));
  await providers.disconnectApple();
  assert.equal(stopped, true);
  assert.deepEqual(await providers.tracks('Spotify', 'P123', 5), [{ id: 'a' }, { id: 'b' }]);
  console.log('Provider adapter checks passed for Apple Music and Spotify.');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
