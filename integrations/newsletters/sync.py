"""Send sanitized issues or a completed mailbox check to the private Radar inbox."""
import datetime
import json
import os
from pathlib import Path
import re
import stat
import sys
import time
import urllib.error
import urllib.request

ENDPOINT = 'https://tech-radar-api-production.up.railway.app/api/intake/newsletters'
SECRET = Path('/workspace/.private-radar/newsletter')
ALLOWED = {'dan@tldrnewsletter.com', 'news@daily.therundown.ai', 'adi@newsletter.agentmail.to',
           'hi@newsletter.thelegalwire.ai', 'thevibefounder@substack.com'}
MAILBOXES = ('personal', 'professional')
LIMITS = dict(sender=254, subject=180, summary=0, receivedAt=40, gmailId=20, mailbox=20,
              headline=132, insight=600, nextStep=350)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def valid_issue(row):
    if not isinstance(row, dict) or row.keys() != LIMITS.keys():
        return False
    for k, limit in LIMITS.items():
        value = row[k]
        if not isinstance(value, str) or len(value) > limit or (k != 'summary' and not value.strip()):
            return False
        if k != 'sender' and re.search(r'@|https?://|www\.|[\x00-\x1f\x7f]', value, re.I):
            return False
    if not row['receivedAt'].endswith('Z'):
        return False
    datetime.datetime.fromisoformat(row['receivedAt'][:-1] + '+00:00')
    return (row['sender'] in ALLOWED and row['mailbox'] in MAILBOXES
            and re.fullmatch(r'[a-fA-F0-9]{12,20}', row['gmailId']))


def request_body(data):
    if isinstance(data, dict) and set(data) == {'issues'}:
        rows = data['issues']
        if isinstance(rows, list) and 1 <= len(rows) <= 20 and all(map(valid_issue, rows)):
            return '', data
    if isinstance(data, dict) and set(data) == {'mailbox', 'submitted'}:
        if (data['mailbox'] in MAILBOXES and type(data['submitted']) is int
                and 0 <= data['submitted'] <= 10000):
            return '/check', data
    raise ValueError('Invalid request')


def submit(data):
    path, payload = request_body(data)
    for item in (SECRET.parent, SECRET):
        info = item.lstat()
        if stat.S_ISLNK(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise PermissionError()
    token = SECRET.read_text().strip()
    if len(token) < 32:
        raise ValueError()
    request = urllib.request.Request(ENDPOINT + path, data=json.dumps(payload, ensure_ascii=False).encode(),
                                     headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token})
    opener = urllib.request.build_opener(NoRedirect)
    for pause in (0, 2, 6):
        time.sleep(pause)
        try:
            with opener.open(request, timeout=25) as reply:
                if reply.status == 202 and json.load(reply) == {'received': True}:
                    return
                raise ValueError()
        except urllib.error.HTTPError as exc:
            if exc.code not in (408, 429, 500, 502, 503, 504):
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            pass
    raise TimeoutError()


if __name__ == '__main__':
    try:
        submit(json.load(sys.stdin))
    except Exception:
        sys.exit('Radar did not confirm this request. Check input, private credential and intake status.')
    print('Radar acknowledged this request.')
