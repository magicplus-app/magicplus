import importlib.util
import io
import json
import os
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

spec = importlib.util.spec_from_file_location('gif_server', 'giphy-service/server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)

class Response(io.BytesIO):
    def __enter__(self): return self
    def __exit__(self, *args): self.close()

class GifTests(unittest.TestCase):
    def test_upstream_filter_and_secret(self):
        data = {'data': [
            {'id': 'abc123', 'title': 'cat', 'images': {'fixed_width_small': {'url': 'https://media.giphy.com/a.gif', 'width': '20', 'height': '30'}, 'downsized': {'url': 'https://media.giphy.com/b.gif'}}},
            {'id': '../bad', 'images': {}},
            {'id': 'evil', 'images': {'fixed_width_small': {'url': 'https://evil.example/a'}, 'downsized': {'url': 'https://giphy.com/b'}}},
        ]}
        with patch.object(server, 'urlopen', return_value=Response(json.dumps(data).encode())) as mocked:
            result = server.search_gifs('cat', 'server-secret')
        self.assertEqual(len(result), 1)
        self.assertNotIn('server-secret', json.dumps(result))
        self.assertIn('api_key=server-secret', mocked.call_args.args[0].full_url)

    def test_authentication_verifies_linked_account_with_relay(self):
        self.assertIsNone(server.authenticate('invalid'))
        opener = unittest.mock.Mock()
        opener.open.return_value = Response(b'{"userId":"account-1"}')
        with patch.object(server, 'build_opener', return_value=opener):
            self.assertEqual(server.authenticate('Bearer ' + 'a' * 64), 'account-1')
            request = opener.open.call_args.args[0]
            self.assertEqual(request.full_url, 'http://magicpluscore-relais-plzg0v:8787/v1/profile/me')
            self.assertTrue(request.get_header('Authorization').startswith('Bearer '))
        opener.open.return_value = Response(b'{}')
        with patch.object(server, 'build_opener', return_value=opener):
            self.assertIsNone(server.authenticate('Bearer ' + 'a' * 64))

    def test_http_authorization_and_cors(self):
        http = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        thread = threading.Thread(target=http.serve_forever, daemon=True); thread.start()
        base = 'http://127.0.0.1:' + str(http.server_port)
        token = {'Authorization': 'Bearer ' + 'a' * 64}
        try:
            with patch.dict(os.environ, {'GIPHY_API_KEY': 'server-secret'}), patch.object(server, 'search_gifs', return_value=[{'id': 'x'}]) as search:
                with self.assertRaises(HTTPError) as error: urlopen(base + '/v1/gifs?q=chat')
                self.assertEqual(error.exception.code, 401); search.assert_not_called()
                with patch.object(server, 'authenticate', return_value=None):
                    with self.assertRaises(HTTPError) as error: urlopen(Request(base + '/v1/gifs', headers=token))
                    self.assertEqual(error.exception.code, 401); search.assert_not_called()
                with patch.object(server, 'authenticate', side_effect=URLError('offline')):
                    with self.assertRaises(HTTPError) as error: urlopen(Request(base + '/v1/gifs', headers=token))
                    self.assertEqual(error.exception.code, 503); search.assert_not_called()
                with patch.object(server, 'authenticate', return_value='account-1'):
                    with urlopen(Request(base + '/v1/gifs?q=chat', headers={**token, 'Origin': 'https://magicplus.iptron.xyz'})) as response:
                        self.assertEqual(json.load(response), {'data': [{'id': 'x'}]})
                        self.assertEqual(response.headers['Access-Control-Allow-Origin'], 'https://magicplus.iptron.xyz')
                with urlopen(Request(base + '/v1/gifs', method='OPTIONS', headers={'Origin': 'https://magicplus.iptron.xyz', 'Access-Control-Request-Headers': 'authorization'})) as response:
                    self.assertEqual(response.status, 204)
                with self.assertRaises(HTTPError) as error:
                    urlopen(Request(base + '/v1/gifs', method='OPTIONS', headers={'Origin': 'https://evil.example'}))
                self.assertEqual(error.exception.code, 403)
        finally:
            http.shutdown(); http.server_close(); thread.join()

if __name__ == '__main__': unittest.main()
