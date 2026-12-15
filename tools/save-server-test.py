"""Run the actual save API handlers against a temporary directory."""
import gzip
import json
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

server = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'server' / 'moo-saves.py'))


class Slots(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        handler = server['Handler']
        h = self.h = handler.__new__(handler)
        h.cfg = {'data_dir': tmp.name, 'max_save_kb': 512}
        h.headers = {'X-Requested-With': 'moo'}
        h.send_json = lambda code, body: (code, body)
        h.send = lambda code, body, mime, headers: (code, body, headers)
        self.root = Path(h.saves_dir())

    def put(self, turn, data, encoding='identity'):
        self.h.headers.update({'X-Save-Meta': json.dumps({'turn': turn}), 'X-Save-Encoding': encoding})
        self.h.read_body = lambda limit: data
        return self.h.api('PUT', '/api/saves/1')[0]

    def test_replace_failure(self):
        payload = gzip.compress(b'first')
        self.assertEqual(self.put(10, payload, 'gzip'), 200)
        with patch('os.replace', side_effect=OSError('disk full')):
            self.assertEqual(self.put(11, b'second'), 500)
        self.assertEqual(self.h.api('GET', '/api/saves/1'), (200, payload, {'X-Save-Encoding': 'gzip'}))
        self.assertEqual(self.h.list_saves()[0]['meta'], {'turn': 10})
        self.assertFalse(list(self.root.glob('*.tmp.*')))

    def test_legacy_and_delete(self):
        (self.root / '1.save').write_bytes(b'old')
        (self.root / '1.json').write_text('{"meta":{"turn":3}}')
        self.assertEqual(self.h.api('GET', '/api/saves/1')[1], b'old')
        self.assertEqual(self.put(4, b'new'), 200)
        self.assertEqual(self.h.api('GET', '/api/saves/1')[1], b'new')
        self.assertEqual([s['meta'] for s in self.h.list_saves()], [{'turn': 4}])
        self.h.api('DELETE', '/api/saves/1')
        self.assertEqual(self.h.list_saves(), [])
        self.assertEqual(self.h.api('GET', '/api/saves/1')[0], 404)

    def test_truncated(self):
        self.put(1, b'abc')
        file = self.root / '1.slot'
        file.write_bytes(file.read_bytes()[:-1])
        self.assertEqual(self.h.list_saves(), [])
        self.assertEqual(self.h.api('GET', '/api/saves/1')[0], 404)


if __name__ == '__main__':
    unittest.main()
